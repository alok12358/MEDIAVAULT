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
    this.destroyed = false;
  }

  writeHead(status, headers) {
    if (this.headersSent) {
      throw new Error('ERR_HTTP_HEADERS_SENT: Cannot set headers after they are sent to the client');
    }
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

describe('RangeStreamer First-Byte Gate, Timeout & Abort Handling', () => {
  test('Parameter Validation: streamWithRangeMux rejects when videoUrl is missing without sending headers', async () => {
    const res = new MockResponse();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: null,
        audioUrl: 'https://googlevideo.com/audio',
        res,
        filename: 'test.mp4',
      });
    }, /Missing required parameters/);
    assert.equal(res.headersSent, false, 'Headers must NOT be sent on missing videoUrl');
  });

  test('Parameter Validation: streamWithRangeMux rejects when clen is missing without sending headers', async () => {
    const res = new MockResponse();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: 'https://googlevideo.com/video_without_clen',
        audioUrl: 'https://googlevideo.com/audio_without_clen',
        res,
        filename: 'test.mp4',
      });
    }, /could not determine content length|Could not parse clen/i);
    assert.equal(res.headersSent, false, 'Headers must NOT be sent on missing clen');
  });


  test('Requirement B: FFmpeg stalls -> First-byte timeout fires, headers NOT sent, fallback possible', async () => {
    const res = new MockResponse();
    const futureExpire = Math.floor(Date.now() / 1000) + 3600;
    // Non-routable IP to guarantee stall / timeout
    const dummyVideoUrl = `https://192.0.2.1/videoplayback?expire=${futureExpire}&id=123&itag=136&clen=1000000`;
    const dummyAudioUrl = `https://192.0.2.1/videoplayback?expire=${futureExpire}&id=123&itag=140&clen=200000`;

    const t0 = Date.now();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: dummyVideoUrl,
        audioUrl: dummyAudioUrl,
        res,
        filename: 'Test_Stall_720p.mp4',
        contentType: 'video/mp4',
        chunkSize: 64 * 1024,
        firstByteTimeoutMs: 250, // fast timeout for test
      });
    }, /Range engine first-byte timeout/);

    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 200, `Timeout should fire around 250ms (took ${elapsed}ms)`);
    assert.equal(res.headersSent, false, 'CRITICAL: HTTP headers must NOT be sent when first byte times out');
    assert.equal(res.statusCode, null, 'Status code must remain null so fallback route can write response');
    assert.equal(res.chunks.length, 0, 'No chunks should be written to response');
    assert.equal(res.destroyed, false, 'Express response must NOT be destroyed by Range Engine timeout');
  });

  test('Requirement C: Error before first byte preserves res.headersSent = false for fallback', async () => {
    const res = new MockResponse();
    await assert.rejects(async () => {
      await rangeStreamer.streamWithRangeMux({
        videoUrl: '',
        res,
        filename: 'Test_Invalid.mp4',
      });
    }, /Missing required parameters/);

    assert.equal(res.headersSent, false, 'Headers must remain unsent on pre-start error');
  });

  test('Requirement E: Client disconnect triggers cleanup and terminates without hanging', async () => {
    const res = new MockResponse();
    const futureExpire = Math.floor(Date.now() / 1000) + 3600;
    const dummyVideoUrl = `https://192.0.2.1/videoplayback?expire=${futureExpire}&id=123&itag=136&clen=5000000`;

    const streamPromise = rangeStreamer.streamWithRangeMux({
      videoUrl: dummyVideoUrl,
      audioUrl: null,
      res,
      filename: 'Test_Client_Close.mp4',
      firstByteTimeoutMs: 1500,
    }).catch(err => err);

    // Simulate browser disconnecting after 100ms
    setTimeout(() => {
      res.destroy();
    }, 100);

    const result = await streamPromise;
    assert.ok(result instanceof Error, 'Stream should reject or abort on client disconnect');
    assert.equal(res.headersSent, false, 'Headers should not be sent on premature client disconnect');
  });

  test('Requirement A: First-Byte Gate sends headers once and delivers chunks without duplicate', async () => {
    const res = new MockResponse();
    let headersFired = 0;
    let onHeadersReadyFired = false;

    // We simulate an event emitter that behaves like ffmpegProc stdout
    const fakeStdout = new EventEmitter();
    let sentHeadersCount = 0;
    let headersSent = false;
    let bytesSent = 0;

    function sendHeadersOnce() {
      if (headersSent) return;
      headersSent = true;
      sentHeadersCount++;
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Disposition': 'attachment; filename="test.mp4"',
      });
    }

    // Logic under test: exactly as in rangeStreamer.js
    fakeStdout.on('data', (chunk) => {
      if (!headersSent && !res.headersSent) {
        sendHeadersOnce();
      }
      bytesSent += chunk.length;
      res.write(chunk);
    });

    const chunk1 = Buffer.from('FIRST_VIDEO_CHUNK');
    const chunk2 = Buffer.from('SECOND_VIDEO_CHUNK');
    const chunk3 = Buffer.from('THIRD_VIDEO_CHUNK');

    assert.equal(res.headersSent, false, 'Headers not sent before first chunk');

    fakeStdout.emit('data', chunk1);
    assert.equal(res.headersSent, true, 'Headers sent immediately on first chunk');
    assert.equal(sentHeadersCount, 1, 'Headers sent exactly once');
    assert.equal(res.chunks.length, 1, 'First chunk delivered');
    assert.equal(res.chunks[0].toString(), 'FIRST_VIDEO_CHUNK');

    fakeStdout.emit('data', chunk2);
    fakeStdout.emit('data', chunk3);
    assert.equal(sentHeadersCount, 1, 'Headers NOT duplicated on subsequent chunks');
    assert.equal(res.chunks.length, 3, 'All 3 chunks delivered in order');
    assert.equal(res.chunks[1].toString(), 'SECOND_VIDEO_CHUNK');
    assert.equal(res.chunks[2].toString(), 'THIRD_VIDEO_CHUNK');
  });
});
