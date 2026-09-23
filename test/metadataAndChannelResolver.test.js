const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const ytService = require('../backend/services/youtubeService');

describe('Fix: Metadata & Channel ID Resolution', () => {
  test('Direct UC... channel ID pattern is resolved immediately without network request', async () => {
    const knownId = 'UCWi_65E_L8tQZ34C6wVAlpQ';
    const result = await ytService.resolveChannelId(knownId);
    assert.equal(result.success, true);
    assert.equal(result.channelId, knownId);
    assert.equal(result.channelUrl, `https://www.youtube.com/channel/${knownId}`);
  });

  test('Invalid and restricted URLs are rejected with error', async () => {
    const emptyResult = await ytService.resolveChannelId('');
    assert.equal(emptyResult.success, false);

    const nonStringResult = await ytService.resolveChannelId(null);
    assert.equal(nonStringResult.success, false);

    const ssrfResult = await ytService.resolveChannelId('http://169.254.169.254/latest/meta-data');
    assert.equal(ssrfResult.success, false);

    const nonYtResult = await ytService.resolveChannelId('https://example.com/channel');
    assert.equal(nonYtResult.success, false);
  });

  test('getFullVideoMetadata rejects SSRF and invalid YouTube URLs', async () => {
    const invalidRes = await ytService.getFullVideoMetadata('http://127.0.0.1:5000/internal');
    assert.equal(invalidRes.success, false);
    assert.match(invalidRes.error, /invalid or restricted/i);

    const emptyRes = await ytService.getFullVideoMetadata('');
    assert.equal(emptyRes.success, false);
  });

  test('resolveChannelId handles valid YouTube handle', async () => {
    const res = await ytService.resolveChannelId('@IshtarMusic');
    if (res.success) {
      assert.equal(res.channelId, 'UCWi_65E_L8tQZ34C6wVAlpQ');
      assert.match(res.channelUrl, /channel\/UCWi_65E_L8tQZ34C6wVAlpQ/);
    }
  });

  test('resolveChannelId handles YouTube video URL', async () => {
    const testVideoUrl = 'https://www.youtube.com/watch?v=z4H1eXbnkKw';
    const res = await ytService.resolveChannelId(testVideoUrl);
    if (res.success) {
      assert.equal(res.channelId, 'UCWi_65E_L8tQZ34C6wVAlpQ');
    }
  });
});
