const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const ytStreamCache = require('../backend/services/youtubeStreamCache');
const { isValidGoogleVideoUrl, isValidStreamEntry, warmStreamCacheFromFormats } = require('../backend/services/youtubeService');

describe('Fix 4 — Stream Cache & URL Validation', () => {
  const sampleVideoId = 'testVid123';
  const futureExpire = Math.floor(Date.now() / 1000) + 7200; // 2 hours from now
  const pastExpire = Math.floor(Date.now() / 1000) - 300;   // 5 minutes ago

  const validVideoUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=136&clen=15000000`;
  const validAudioUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=140&clen=3000000`;

  beforeEach(() => {
    ytStreamCache.invalidate(sampleVideoId);
  });

  test('Cache Hit: should store and retrieve valid stream entry', () => {
    const success = ytStreamCache.setStreamInfo(sampleVideoId, '720p', 'video', {
      videoUrl: validVideoUrl,
      audioUrl: validAudioUrl,
      videoItag: '136',
      audioItag: '140',
    });
    assert.equal(success, true);

    const cached = ytStreamCache.getStreamInfo(sampleVideoId, '720p', 'video');
    assert.ok(cached);
    assert.equal(cached.videoId, sampleVideoId);
    assert.equal(cached.videoUrl, validVideoUrl);
    assert.equal(cached.audioUrl, validAudioUrl);
    assert.equal(cached.isDASH, true);
  });

  test('Cache Miss: should return null for non-existent key', () => {
    const cached = ytStreamCache.getStreamInfo(sampleVideoId, 'nonexistent', 'video');
    assert.equal(cached, null);
  });

  test('Cache Expiry: expired stream URL should be detected and evicted', () => {
    const expiredVideoUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${pastExpire}&id=123&itag=136&clen=15000000`;
    ytStreamCache.setStreamInfo(sampleVideoId, 'expiredFmt', 'video', {
      videoUrl: expiredVideoUrl,
      audioUrl: null,
    });

    const cached = ytStreamCache.getStreamInfo(sampleVideoId, 'expiredFmt', 'video');
    assert.equal(cached, null);
  });

  test('URL Validation: isValidGoogleVideoUrl should only accept valid googlevideo.com hosts', () => {
    assert.equal(isValidGoogleVideoUrl(validVideoUrl), true);
    assert.equal(isValidGoogleVideoUrl('https://rr5---sn-gwpa-25ues.googlevideo.com/videoplayback?expire=123'), true);
    assert.equal(isValidGoogleVideoUrl('https://googlevideo.com/videoplayback'), true);
    
    // Malicious/invalid URLs must be rejected
    assert.equal(isValidGoogleVideoUrl('https://evil-googlevideo.com/test'), false);
    assert.equal(isValidGoogleVideoUrl('http://169.254.169.254/latest/meta-data'), false);
    assert.equal(isValidGoogleVideoUrl('javascript:alert(1)'), false);
    assert.equal(isValidGoogleVideoUrl(''), false);
    assert.equal(isValidGoogleVideoUrl(null), false);
  });

  test('Entry Validation: isValidStreamEntry should reject malformed entries', () => {
    assert.equal(isValidStreamEntry({ videoUrl: validVideoUrl, audioUrl: validAudioUrl }), true);
    assert.equal(isValidStreamEntry({ videoUrl: 'https://attacker.com/fake.mp4' }), false);
    assert.equal(isValidStreamEntry({ videoUrl: validVideoUrl, audioUrl: 'http://evil.com/audio' }), false);
    assert.equal(isValidStreamEntry(null), false);
    assert.equal(isValidStreamEntry({}), false);
  });

  test('warmStreamCacheFromFormats populates multiple lookup keys', () => {
    const formats = [
      { format_id: '136', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', url: validVideoUrl, tbr: 690 },
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', url: validAudioUrl, tbr: 129 },
    ];

    warmStreamCacheFromFormats(sampleVideoId, formats);

    // Check multiple candidate keys
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '720p', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '136+bestaudio', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '136', 'video'));
  });

  test('warmStreamCacheFromFormats caches 1080p, 720p60, and progressive 22 formats', () => {
    const p22Url = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=22&clen=25000000`;
    const v1080Url = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=137&clen=45000000`;
    const v298Url = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${futureExpire}&id=123&itag=298&clen=30000000`;

    const formats = [
      { format_id: '22', height: 720, vcodec: 'avc1.64001F', acodec: 'mp4a.40.2', url: p22Url, tbr: 1500 },
      { format_id: '136', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', url: validVideoUrl, tbr: 690 },
      { format_id: '298', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', url: v298Url, tbr: 1200 },
      { format_id: '137', height: 1080, vcodec: 'avc1.640028', acodec: 'none', url: v1080Url, tbr: 2500 },
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', url: validAudioUrl, tbr: 129 },
    ];

    warmStreamCacheFromFormats(sampleVideoId, formats);

    // 1080p keys
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '1080p', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '137+bestaudio', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '137', 'video'));

    // 720p60 keys
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '298+bestaudio', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '298', 'video'));

    // Progressive format 22 preferred for 720p
    const cached720 = ytStreamCache.getStreamInfo(sampleVideoId, '720p', 'video');
    assert.ok(cached720);
    assert.equal(cached720.videoItag, '22', 'Progressive 22 should be preferred in cache for 720p');
    assert.equal(cached720.audioUrl, null, 'Progressive stream does not require separate audio stream');
  });

  test('Stale Stream URL: entry within 60s of expire is evicted as stale', () => {
    const nearExpiryTime = Math.floor(Date.now() / 1000) + 30; // only 30s left
    const nearExpiredUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${nearExpiryTime}&id=123&itag=136&clen=15000000`;
    
    ytStreamCache.setStreamInfo(sampleVideoId, 'nearExpiry', 'video', {
      videoUrl: nearExpiredUrl,
      audioUrl: null,
    });

    const cached = ytStreamCache.getStreamInfo(sampleVideoId, 'nearExpiry', 'video');
    assert.equal(cached, null, 'Near-expiry stream URL must be treated as expired/stale');
  });

  test('Invalidation: invalidate clears all keys for videoId', () => {
    ytStreamCache.setStreamInfo(sampleVideoId, '720p', 'video', { videoUrl: validVideoUrl });
    ytStreamCache.setStreamInfo(sampleVideoId, '1080p', 'video', { videoUrl: validVideoUrl });
    
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '720p', 'video'));
    assert.ok(ytStreamCache.getStreamInfo(sampleVideoId, '1080p', 'video'));

    ytStreamCache.invalidate(sampleVideoId);

    assert.equal(ytStreamCache.getStreamInfo(sampleVideoId, '720p', 'video'), null);
    assert.equal(ytStreamCache.getStreamInfo(sampleVideoId, '1080p', 'video'), null);
  });
});
