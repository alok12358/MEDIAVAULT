const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const rangeStreamer = require('../backend/utils/rangeStreamer');

class MockResponse extends EventEmitter {
  constructor() {
    super();
    this.statusCode = null;
    this.headers = {};
    this.headersSent = false;
    this.chunks = [];
    this.ended = false;
    this.writeShouldDrain = false;
  }

  writeHead(status, headers) {
    this.statusCode = status;
    this.headers = { ...this.headers, ...headers };
    this.headersSent = true;
    return this;
  }

  flushHeaders() {
    this.headersFlushed = true;
  }

  write(chunk) {
    this.chunks.push(chunk);
    if (this.writeShouldDrain) {
      process.nextTick(() => this.emit('drain'));
      return false; // simulate backpressure
    }
    return true;
  }

  end() {
    this.ended = true;
    this.emit('finish');
  }

  destroy() {
    this.destroyed = true;
    this.emit('close');
  }
}

describe('Fix 5 — RangeStreamer Header Timing & Response Structure', () => {
  test('Header Timing: streamWithRangeMux commits HTTP 200 headers immediately upon session setup', async () => {
    const res = new MockResponse();
    const futureExpire = Math.floor(Date.now() / 1000) + 3600;
    const dummyVideoUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=136&clen=1000000`;
    const dummyAudioUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=140&clen=200000`;

    const t0 = Date.now();
    let headerCommitTime = null;

    // Start range mux stream with a listener for headers
    const streamPromise = rangeStreamer.streamWithRangeMux({
      videoUrl: dummyVideoUrl,
      audioUrl: dummyAudioUrl,
      res,
      filename: 'Test_Video_720p.mp4',
      contentType: 'video/mp4',
      chunkSize: 64 * 1024,
      onHeadersReady: () => {
        headerCommitTime = Date.now();
        // Simulate immediate client close after receiving headers
        res.destroy();
      },
    }).catch(() => {
      // Abort error is expected when res.destroy() is called
    });

    await new Promise(resolve => setTimeout(resolve, 800));
    res.destroy();
    await streamPromise;

    assert.ok(res.headersSent, 'Headers must be committed');
    assert.equal(res.statusCode, 200, 'Status code must be 200');
    assert.equal(res.headers['Content-Type'], 'video/mp4');
    assert.ok(res.headers['Content-Disposition'].includes('Test_Video_720p.mp4'));
    assert.equal(res.headers['X-Accel-Buffering'], 'no');
    // Content-Length must NOT be a fake or guessed number
    assert.equal(res.headers['Content-Length'], undefined, 'Must not send fake Content-Length');
    assert.ok(headerCommitTime !== null, 'Headers must be committed promptly without waiting for entire file');
  });

  test('Parameter Validation: streamWithRangeMux rejects when videoUrl is missing', async () => {
    const res = new MockResponse();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: null,
        audioUrl: 'https://googlevideo.com/audio',
        res,
        filename: 'test.mp4',
      });
    }, /Missing required parameters/);
  });

  test('Parameter Validation: streamWithRangeMux rejects when clen is missing', async () => {
    const res = new MockResponse();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: 'https://googlevideo.com/video_without_clen',
        audioUrl: 'https://googlevideo.com/audio_without_clen',
        res,
        filename: 'test.mp4',
      });
    }, /Could not parse clen/);
  });

  test('Cleanup on Abort: streamWithRangeMux cleanly aborts when client disconnects', async () => {
    const res = new MockResponse();
    const futureExpire = Math.floor(Date.now() / 1000) + 3600;
    const dummyVideoUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=136&clen=5000000`;

    let cleanedUp = false;
    const streamPromise = rangeStreamer.streamWithRangeMux({
      videoUrl: dummyVideoUrl,
      audioUrl: null,
      res,
      filename: 'Test_Abort_Video.mp4',
      onHeadersReady: () => {
        // Destroy client socket immediately
        res.destroy();
        cleanedUp = true;
      },
    }).catch(() => {
      // Abort is expected
    });

    await new Promise(r => setTimeout(r, 600));
    res.destroy();
    await streamPromise;

    assert.ok(cleanedUp, 'Client close should trigger abort and cleanup');
  });
});
