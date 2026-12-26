const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const { Writable } = require('node:stream');
const { planFormats, choosePlan } = require('../../backend/utils/youtubeFormats');

const bin = require.resolve('../../backend/utils/binManager');
const original = require.cache[bin];
require.cache[bin] = {loaded:true, exports:{getFfmpegPath:() => 'ffmpeg'}};
const { streamRangeToSocket, streamWithRangeMux, fetchRangeChunkCurl } = require('../../backend/utils/rangeStreamer');
if (original) require.cache[bin] = original;
else delete require.cache[bin];

const source = (id, size) => `https://cdn.googlevideo.com/videoplayback?itag=${id}&clen=${size}`;
const video = {format_id:'137', height:1080, vcodec:'avc1', acodec:'none', ext:'mp4', url:source(137,1048576)};
const audio = {format_id:'140', vcodec:'none', acodec:'mp4a', ext:'m4a', url:source(140,524288)};
const opus = {...audio, format_id:'251', acodec:'opus', ext:'webm', abr:155, url:source(251,600000)};

test('only real tiers, no DRM, no unsigned estimates used as byte counts, no signed URLs in output', () => {
  const plans = planFormats([video, audio, opus, {...video, height:2160, has_drm:true},
    {...video, height:720, url:'https://cdn.googlevideo.com/videoplayback', filesize_approx:600000},
    {...video, height:480, url:null}, {...video, height:360, vcodec:'none'}]);
  assert.deepEqual(plans.map(p => p.quality.formatId), ['1080p','720p','mp3_best']);
  assert.equal(plans[0].selector, '137+140');
  assert.equal(plans[0].quality.size,'1.5 MB');
  assert.equal(plans[0].quality.ext,'mp4');
  assert.equal(plans[1].quality.rangeEligible,false);
  assert.equal(plans[2].selector,'251');
  assert.doesNotMatch(JSON.stringify(plans.map(p => p.quality)), /googlevideo|videoplayback/);
  assert.equal(choosePlan(plans,'2160p'),undefined);
  assert.equal(choosePlan(plans,'best[height<=720]'),undefined);
  assert.equal(choosePlan(plans,'720p_instant'),plans[1]);
  assert.equal(planFormats([{...audio,has_drm:true},video]).length,0);
});

test('vertical Shorts, progressive MP4, 60fps, high resolutions and audio-only sources', () => {
  const plans = planFormats([audio, {...video,width:1080,height:1920,fps:60}, video,
    {...video,format_id:'22',height:720,acodec:'mp4a',url:source(22,5000)},
    ...[144,240,360,480,1440,2160,4320].map(height => ({...video,height}))]);
  assert.equal(plans.length,10);
  assert.equal(choosePlan(plans,'1080p').quality.fps,60);
  assert.equal(choosePlan(plans,'4k').quality.ext,'mkv');
  assert.equal(choosePlan(plans,'4320p').quality.rangeEligible,true);
  assert.equal(choosePlan(plans,'720p').quality.isProgressive,true);
  assert.equal(choosePlan(plans,null).selector,'22');
  assert.equal(choosePlan(planFormats([audio]),'720p'),undefined);
  assert.equal(planFormats([video])[0].quality.hasAudio,false);
  assert.ok(!planFormats([video,audio],{allowDirect:false})[0].quality.rangeEligible);
});

async function origin(t, handler) {
  const server = http.createServer(handler).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => {server.closeAllConnections();server.close();});
  return 'http://127.0.0.1:' + server.address().port;
}
function output() {
  const data = [];
  const res = new Writable({highWaterMark:32, write(chunk, _, done) {data.push(chunk);setImmediate(done);}});
  res.writeHead = (status, headers) => {assert.equal(status,200);res.headers = headers;};
  res.bytes = () => Buffer.concat(data);
  return res;
}

test('wrong byte offsets and ignored ranges are rejected before writing', async t => {
  const url = await origin(t,(req,res) => {
    if (req.url !== '/ignored') res.writeHead(206,{'Content-Range':'bytes 1-4/8'});
    res.end('abcd');
  });
  const out = output();
  await assert.rejects(streamRangeToSocket(url,8,out,4),/Content-Range/);
  assert.equal(out.bytes().length,0);
  if (spawnSync('curl',['--version']).status === 0) {
    await assert.rejects(fetchRangeChunkCurl(url + '/ignored',4,7,null,null,8),/Content-Range/);
    await assert.rejects(fetchRangeChunkCurl(url,0,3,null,null,8),/Content-Range/);
  }
});

test('first byte timeout stops pending reads and leaves the response available for fallback',async t => {
  const url = await origin(t, () => {});
  const res = output();
  await assert.rejects(streamWithRangeMux({videoUrl:url,videoClen:80,progressive:true,proxy:null,
    res,filename:'test.mp4',firstByteTimeoutMs:75}),/Timed out/);
  assert.equal(res.headers,undefined);
  assert.equal(res.destroyed,false);
});

const available = ['ffmpeg','ffprobe'].every(name => spawnSync(name,['-version']).status === 0);
test('real FFmpeg output retains both tracks and genuine MP3 audio', {skip:!available}, async t => {
  const generate = args => execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i',...args,'pipe:1']);
  const files = {
    '/audio':generate(['sine=frequency=440:duration=1','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4']),
    '/video':generate(['color=c=blue:s=1280x720:r=6:d=1','-c:v','libx264','-threads','2','-preset','ultrafast',
      '-movflags','frag_keyframe+empty_moov','-f','mp4']),
  };
  const url = await origin(t,(req,res) => {
    const data = files[req.url];
    const [start,end] = req.headers.range.slice(6).split('-').map(Number);
    res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${data.length}`});
    res.end(data.subarray(start,end+1));
  });
  for (const contentType of ['video/mp4','video/x-matroska','audio/mpeg']) {
    const res = output(), audioOnly = contentType === 'audio/mpeg';
    const result = await streamWithRangeMux({videoUrl:url+'/video',audioUrl:url+'/audio',res,filename:'sample',
      videoClen:files['/video'].length,audioClen:files['/audio'].length,contentType,proxy:null,audioOnly,chunkSize:1024});
    assert.equal(res.headers['Content-Type'],contentType);
    assert.equal(res.bytes().length,result.bytesSent);
    const {streams,format} = JSON.parse(execFileSync('ffprobe',['-loglevel','error','-show_streams',
      '-show_format','-of','json','pipe:0'],{input:res.bytes()}));
    assert.ok(streams.some(s => s.codec_name === (audioOnly ? 'mp3' : 'aac')));
    assert.equal(streams.length,audioOnly ? 1 : 2);
    assert.match(format.format_name, audioOnly ? /mp3/ : contentType === 'video/mp4' ? /mp4/ : /matroska/);
    if (!audioOnly) assert.equal(streams.find(s => s.codec_type==='video').height,720);
  }
});
