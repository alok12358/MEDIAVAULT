const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { extractQualities } = require('../backend/services/youtubeService');

describe('Fix 6 — Format Priority (progressive || dashMatch)', () => {
  test('720p with progressive format 22 AND DASH 136: prefers progressive 22', () => {
    const formats = [
      // Format 22 (progressive 720p with both video and audio)
      { format_id: '22', height: 720, vcodec: 'avc1.64001F', acodec: 'mp4a.40.2', ext: 'mp4', filesize: 25000000 },
      // Format 136 (DASH video only)
      { format_id: '136', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', ext: 'mp4', filesize: 22000000, tbr: 690 },
      // Audio
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', filesize: 4000000, tbr: 129 },
    ];

    const qualities = extractQualities(formats);
    const q720 = qualities.find(q => q.label === '720p');

    assert.ok(q720, '720p quality tier must be present');
    assert.equal(q720.formatId, '22', 'Should select progressive format 22 when present');
  });

  test('720p with DASH only (no format 22): selects 136+bestaudio', () => {
    const formats = [
      // Only DASH format 136
      { format_id: '136', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', ext: 'mp4', filesize: 22000000, tbr: 690 },
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', filesize: 4000000, tbr: 129 },
    ];

    const qualities = extractQualities(formats);
    const q720 = qualities.find(q => q.label === '720p');

    assert.ok(q720, '720p quality tier must be present');
    assert.equal(q720.formatId, '136+bestaudio', 'Should fallback cleanly to DASH when format 22 is missing');
  });

  test('1080p DASH only: selects 137+bestaudio', () => {
    const formats = [
      { format_id: '137', height: 1080, vcodec: 'avc1.640028', acodec: 'none', ext: 'mp4', filesize: 60000000, tbr: 1800 },
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', filesize: 4000000, tbr: 129 },
    ];

    const qualities = extractQualities(formats);
    const q1080 = qualities.find(q => q.label === '1080p');

    assert.ok(q1080, '1080p quality tier must be present');
    assert.equal(q1080.formatId, '137+bestaudio', '1080p must use DASH 137');
  });

  test('Incompatible progressive format (e.g. webm / vp9): falls back to DASH', () => {
    const formats = [
      // Progressive but webm / non-mp4
      { format_id: '99', height: 720, vcodec: 'vp9', acodec: 'opus', ext: 'webm', filesize: 20000000 },
      // DASH MP4
      { format_id: '136', height: 720, vcodec: 'avc1.4d401f', acodec: 'none', ext: 'mp4', filesize: 22000000, tbr: 690 },
      { format_id: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', filesize: 4000000, tbr: 129 },
    ];

    const qualities = extractQualities(formats);
    const q720 = qualities.find(q => q.label === '720p');

    assert.ok(q720);
    assert.equal(q720.formatId, '136+bestaudio', 'Incompatible progressive format should not be preferred');
  });
});
