const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {resolve} = require('node:path');
const {Writable, Readable} = require('node:stream');
const security = require('../../backend/utils/security');
function boot(axios) {
  const module = {exports: {}};
  runInNewContext(readFileSync(resolve(__dirname,'../../backend/services/downloader.js'),'utf8'), {
    module, URL, AbortController, require: id => id === 'axios' ? axios : id === '../utils/security' ? security : require(id)
  });
  return module.exports;
}
function response() {
  const res = new Writable({write(chunk, encoding, cb) { this.chunks.push(chunk); cb(); }});
  res.chunks = []; res.headers = {};
  res.setHeader = (k,v) => {res.headers[k.toLowerCase()] = v;};
  res.status = n => { res.code = n; return res; };
  res.json = data => {res.body = data; return res;};
  res.attachment = name => {res.filename = name;};
  return res;
}
test('allows real CDN subdomains but not lookalike or credential URLs', () => {
  const allowed = ['cdninstagram.com'];
  assert.equal(security.isAllowedHost('https://scontent.cdninstagram.com/photo',allowed),true);
  assert.equal(security.isAllowedHost('https://cdninstagram.com.example.test/photo',allowed),false);
  assert.equal(security.isAllowedHost('https://user:pass@cdninstagram.com/photo',allowed),false);
});
test('uses upstream media type and passes range/status correctly', async () => {
  const res = response();
  const {proxyDownload} = boot(async opts => {
    assert.equal(opts.headers.Range, 'bytes=0-1');
    return {status:206,headers:{'content-type':'image/png','content-length':'2','content-range':'bytes 0-1/3'}, data:Readable.from([Buffer.from('ab')])};
  });
  await proxyDownload(res,'https://scontent.cdninstagram.com/picture','photo.mp4',{range:'bytes=0-1'});
  assert.equal(res.filename,'photo.png');
  assert.equal(res.code,206);
  assert.equal(res.headers['content-range'],'bytes 0-1/3');
  assert.equal(Buffer.concat(res.chunks).toString(),'ab');
});
test('blocks redirects outside the provider allowlist', async () => {
  let requests=0;
  const {proxyDownload} = boot(async () => {requests++; return {status:302,headers:{location:'https://example.test/other'},data:Readable.from([])};});
  const res=response();
  await proxyDownload(res,'https://cdninstagram.com/picture','photo');
  assert.equal(requests,1);
  assert.equal(res.code,502);
});
test('rejects HTML error pages instead of downloading as video', async () => {
  const {proxyDownload} = boot(async () => ({status:200,headers:{'content-type':'text/html'},data:Readable.from(['not media'])}));
  const res=response();
  await proxyDownload(res,'https://cdninstagram.com/file.mp4','hello');
  assert.equal(res.code,502);
  assert.equal(res.filename,undefined);
});
test('recognizes audio and image formats', () => {
  const {mediaDetails}=boot(async()=>{});
  assert.equal(mediaDetails('audio/mpeg','https://cdninstagram.com/file').ext,'.mp3');
  assert.equal(mediaDetails('application/octet-stream','https://cdninstagram.com/file.webp?token=test').ext,'.webp');
});
