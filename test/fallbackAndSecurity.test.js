const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isSafeUrl, sanitizeFilename, sanitizeFormatId, sanitizeMediaType } = require('../backend/utils/security');
const { isYouTubeUrl, canonicalizeYouTubeUrl, isRangeEngineEligible } = require('../backend/services/youtubeService');

describe('Security & Fallback Integrity', () => {
  test('Security: isSafeUrl rejects SSRF and dangerous URLs', () => {
    assert.equal(isSafeUrl('http://169.254.169.254/latest/meta-data'), false);
    assert.equal(isSafeUrl('http://127.0.0.1:8080'), false);
    assert.equal(isSafeUrl('http://localhost:3000'), false);
    assert.equal(isSafeUrl('file:///etc/passwd'), false);
    assert.equal(isSafeUrl('javascript:alert(1)'), false);
    assert.equal(isSafeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  });

  test('Security: isYouTubeUrl validates legitimate YouTube domains only', () => {
    assert.equal(isYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isYouTubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
    assert.equal(isYouTubeUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isYouTubeUrl('https://youtube.com/shorts/dQw4w9WgXcQ'), true);
    assert.equal(isYouTubeUrl('https://notyoutube.com/watch?v=dQw4w9WgXcQ'), false);
    assert.equal(isYouTubeUrl('https://evil.com/youtube.com'), false);
  });

  test('Security: sanitizeFilename strips path traversal and invalid characters', () => {
    const dangerous = '../../../etc/passwd\0evil*name?.mp4';
    const clean = sanitizeFilename(dangerous, 'fallback');
    assert.ok(!clean.includes('/'));
    assert.ok(!clean.includes('\\'));
    assert.ok(!clean.includes('\0'));
    assert.ok(!clean.includes('*'));
    assert.ok(!clean.includes('?'));
  });

  test('Audio Isolation: Audio requests strictly bypass Range Engine', () => {
    assert.equal(isRangeEngineEligible('mp3_best', 'audio'), false);
    assert.equal(isRangeEngineEligible('140', 'audio'), false);
    assert.equal(isRangeEngineEligible('251', 'audio'), false);
  });

  test('URL Canonicalization: standardizes tracking and playlist params', () => {
    const dirty = 'https://www.youtube.com/watch?v=z4H1eXbnkKw&list=PL123&index=2&si=track123';
    const clean = canonicalizeYouTubeUrl(dirty);
    assert.ok(clean.includes('v=z4H1eXbnkKw'));
    assert.ok(!clean.includes('list='));
    assert.ok(!clean.includes('si='));
  });
});
