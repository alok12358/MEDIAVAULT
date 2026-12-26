const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');

// Stub only the process boundary. Exercise the real catalog, stream cache and selectors.
test('watch, share and Shorts requests reuse verified formats without leaking signed links', async t => {
  const manager = require.resolve('../../backend/utils/binManager');
  const service = require.resolve('../../backend/services/youtubeService');
  const previous = require.cache[manager];
  require.cache[manager] = {loaded:true, exports:{
    BIN_DIR:__dirname, getFfmpegPath:() => 'ffmpeg', getYtDlpPathSync:() => 'fixture', ensureYtDlpReady:async () => 'fixture',
  }};
  t.after(() => {
    delete require.cache[service];
    if (previous) require.cache[manager] = previous;
    else delete require.cache[manager];
  });
  let calls = 0;
  const data = {
    id:'abcdefghijk', title:'Shorts test', duration:90, formats:[
      {format_id:'313',url:'https://cdn.googlevideo.com/videoplayback?clen=3333&secret=test',width:2160,height:3840,
        vcodec:'vp9',acodec:'none',ext:'webm'},
      {format_id:'251',url:'https://cdn.googlevideo.com/videoplayback?clen=555&secret=test',
        vcodec:'none',acodec:'opus',ext:'webm'},
    ],
  };
  t.mock.method(require('node:child_process'), 'spawn', (command, args) => {
    calls++;
    assert.equal(command,'fixture');
    assert.ok(args.includes('--dump-single-json'));
    const proc = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
    setImmediate(() => {
      proc.stdout.end(JSON.stringify(data));
      proc.stderr.end();
      proc.emit('close',0);
    });
    return proc;
  });
  const yt = require(service);
  const share = 'https://youtu.be/abcdefghijk?si=test';
  const [a,b,c] = await Promise.all([share,'https://youtube.com/shorts/abcdefghijk',
    'https://www.youtube.com/watch?v=abcdefghijk&list=extra'].map(yt.getVideoInfo));
  assert.deepEqual(a,b);
  assert.deepEqual(b,c);
  assert.equal(a.success,true);
  assert.equal(a.durationFormatted,'1:30');
  assert.deepEqual(a.qualities.map(q => q.formatId),['2160p','mp3_best']);
  assert.doesNotMatch(JSON.stringify(a), /googlevideo|secret|selector/);
  const plan = await yt.resolveDownload(share,'2160p','video');
  assert.equal(plan.selector,'313+251');
  assert.equal(plan.quality.ext,'mkv');
  assert.equal(plan.stream.videoClen,3333);
  assert.equal(plan.stream.audioClen,555);
  const audio = await yt.resolveDownload(share,'mp3_best','audio');
  assert.equal(audio.stream.audioClen,555);
  assert.equal(audio.stream.videoUrl,null);
  await assert.rejects(yt.resolveDownload(share,'1080p','video'),{status:422});
  assert.equal(calls,1);
  data.id = 'zyxwvutsrqp';
  data.is_live = true;
  assert.equal((await yt.getVideoInfo('https://youtu.be/zyxwvutsrqp')).code,422);
  data.is_live = false;
  data.availability = 'private';
  assert.equal((await yt.getVideoInfo('https://youtu.be/zyxwvutsrqp')).code,403);
  assert.equal(calls,3);
});
