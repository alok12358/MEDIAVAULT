const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isRangeEngineEligible } = require('../backend/services/youtubeService');

describe('Fix 1 — Range Engine Eligibility Helper', () => {
  test('should accept 136+bestaudio (720p DASH)', () => {
    assert.equal(isRangeEngineEligible('136+bestaudio', 'video'), true);
  });

  test('should accept 137+bestaudio (1080p DASH)', () => {
    assert.equal(isRangeEngineEligible('137+bestaudio', 'video'), true);
  });

  test('should accept 298+bestaudio (720p60 DASH)', () => {
    assert.equal(isRangeEngineEligible('298+bestaudio', 'video'), true);
  });

  test('should accept 299+bestaudio (1080p60 DASH)', () => {
    assert.equal(isRangeEngineEligible('299+bestaudio', 'video'), true);
  });

  test('should accept 136+140 and 137+140', () => {
    assert.equal(isRangeEngineEligible('136+140', 'video'), true);
    assert.equal(isRangeEngineEligible('137+140', 'video'), true);
  });

  test('should accept standalone video itags: 136, 137, 298, 299, 22', () => {
    assert.equal(isRangeEngineEligible('136', 'video'), true);
    assert.equal(isRangeEngineEligible('137', 'video'), true);
    assert.equal(isRangeEngineEligible('298', 'video'), true);
    assert.equal(isRangeEngineEligible('299', 'video'), true);
    assert.equal(isRangeEngineEligible('22', 'video'), true);
  });

  test('should accept resolution labels: 720p, 1080p, 720p_instant, 1080p_instant', () => {
    assert.equal(isRangeEngineEligible('720p', 'video'), true);
    assert.equal(isRangeEngineEligible('1080p', 'video'), true);
    assert.equal(isRangeEngineEligible('720p_instant', 'video'), true);
    assert.equal(isRangeEngineEligible('1080p_instant', 'video'), true);
  });

  test('should REJECT audio-only requests and audio types', () => {
    assert.equal(isRangeEngineEligible('mp3_best', 'audio'), false);
    assert.equal(isRangeEngineEligible('mp3_best', 'video'), false);
    assert.equal(isRangeEngineEligible('140', 'audio'), false);
    assert.equal(isRangeEngineEligible('251', 'audio'), false);
    assert.equal(isRangeEngineEligible('audio', 'audio'), false);
    assert.equal(isRangeEngineEligible('720p', 'audio'), false);
  });

  test('should REJECT invalid/malformed selectors', () => {
    assert.equal(isRangeEngineEligible('', 'video'), false);
    assert.equal(isRangeEngineEligible(null, 'video'), false);
    assert.equal(isRangeEngineEligible(undefined, 'video'), false);
    assert.equal(isRangeEngineEligible('unknown', 'video'), false);
    assert.equal(isRangeEngineEligible('../../etc/passwd', 'video'), false);
    assert.equal(isRangeEngineEligible('99999+bestaudio', 'video'), false);
  });
});
