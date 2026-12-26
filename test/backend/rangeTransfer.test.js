const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Writable } = require('node:stream');
const { once } = require('node:events');
const { facebookVideoLinks } = require('../../backend/utils/facebookVideoLinks');
// Avoid the binary manager's startup download during isolated HTTP tests.
const binPath = require.resolve('../../backend/utils/binManager');
const original = require.cache[binPath];
require.cache[binPath] = { loaded: true, exports: {} };
const { streamRangeToSocket } = require('../../backend/utils/rangeStreamer');
if (original) require.cache[binPath] = original;
else delete require.cache[binPath];

test('parallel ranges stay ordered, retry short reads and respect backpressure', async t => {
  const source = Buffer.from('0123456789abcdefghijklm');
  let active = 0, peak = 0, truncated = false;
  const server = http.createServer((req, res) => {
    const [start, end] = req.headers.range.slice(6).split('-').map(Number);
    peak = Math.max(peak, ++active);
    setTimeout(() => {
      active--;
      res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + source.length });
      const shorten = start === 8 && !truncated;
      if (shorten) truncated = true;
      res.end(source.subarray(start, end + (shorten ? 0 : 1)));
    }, start === 0 ? 50 : 5);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const chunks = [];
  const output = new Writable({highWaterMark: 1, write(data, _, done) {
    chunks.push(data);
    setTimeout(done, 4);
  }});
  await streamRangeToSocket('http://127.0.0.1:' + server.address().port, source.length, output, 4);
  assert.equal(peak, 2);
  assert.ok(truncated);
  assert.deepEqual(Buffer.concat(chunks), source);
});

test('cancellation closes pending reads without writing to the client', async t => {
  const controller = new AbortController();
  const server = http.createServer(() => controller.abort());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const output = new Writable({write() { assert.fail('unexpected write'); }});
  await streamRangeToSocket('http://127.0.0.1:' + server.address().port, 100, output, 10, null, controller.signal);
  assert.ok(controller.signal.aborted);
});

test('Facebook offers direct progressive files once and keeps a merge option for separate tracks', () => {
  const file = {url:'https://video.xx.fbcdn.net/media.mp4',height:720,acodec:'aac',vcodec:'h264'};
  const links = facebookVideoLinks([file, file, {...file, height:1080, acodec:'none'}], 'https://facebook.com/watch?v=42');
  assert.deepEqual(links.map(l => l.quality), ['720p', 'best']);
  assert.equal(links[0].url, file.url);
  assert.ok(!links[1].isDirect);
  assert.ok(!facebookVideoLinks([{...file,protocol:'m3u8_native'}], 'example')[0].isDirect);
});

test('the first range is small and direct MP4 streams start only after validation', async t => {
  const { streamWithRangeMux } = require('../../backend/utils/rangeStreamer');
  const source = Buffer.alloc(3 * 1024 * 1024 + 31);
  for (let i = 0; i < source.length; ++i) source[i] = i % 251;
  const ranges = [];
  const server = http.createServer((req, res) => {
    const [start, end] = req.headers.range.slice(6).split('-').map(Number);
    ranges.push([start, end]);
    res.writeHead(206, {'Content-Range': 'bytes ' + start + '-' + end + '/' + source.length});
    res.end(source.subarray(start, end + 1));
  });
  server.listen(0,'127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const chunks = [], headers = {};
  const output = new Writable({write(chunk, _, done) {
    assert.equal(headers['Content-Length'], source.length);
    chunks.push(chunk);
    done();
  }});
  output.setHeader = (key,value) => { headers[key] = value; };
  output.writeHead = (code, fields) => {
    assert.equal(code, 200);
    Object.assign(headers, fields);
  };
  const result = await streamWithRangeMux({
    videoUrl:'http://127.0.0.1:' + server.address().port, videoClen:source.length, progressive:true,
    res:output, filename:'sample.mp4', proxy:null
  });
  assert.equal(result.bytesSent, source.length);
  assert.ok(ranges.some(([a,b]) => a === 0 && b === 262143));
  assert.equal(headers['Content-Type'], 'video/mp4');
  assert.deepEqual(Buffer.concat(chunks), source);
});
