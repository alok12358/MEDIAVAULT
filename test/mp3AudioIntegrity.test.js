const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const ytService = require('../backend/services/youtubeService');
const { getFfmpegPath } = require('../backend/utils/binManager');

describe('Fix — MP3 Audio Integrity & Format Selection', () => {

  it('buildFormatSelector for audio returns strictly audio-only formats and NEVER falls back to /best or video', () => {
    const audioSelector = ytService.buildFormatSelector('mp3_best', true);
    assert.ok(typeof audioSelector === 'string', 'Selector must be a string');
    assert.ok(audioSelector.includes('bestaudio'), 'Selector must specify bestaudio');
    assert.ok(audioSelector.includes('140'), 'Selector must support format 140 (AAC M4A)');
    assert.ok(audioSelector.includes('251'), 'Selector must support format 251 (Opus WebM)');
    
    // CRITICAL: MUST NOT end with /best or include video formats like 18 or 22
    assert.strictEqual(audioSelector.includes('/best/'), false, 'Must not include /best/ in middle');
    assert.strictEqual(audioSelector.endsWith('/best'), false, 'Must NEVER end with /best (prevents falling back to format 18 video)');
    assert.strictEqual(audioSelector.includes('/18'), false, 'Must not include format 18 (360p video)');
    assert.strictEqual(audioSelector.includes('/22'), false, 'Must not include format 22 (720p video)');
  });

  it('buildFormatSelector for video formats remains untouched', () => {
    const v720 = ytService.buildFormatSelector('720p', false);
    assert.ok(v720.includes('720'), '720p selector must retain 720 targeting');
    assert.ok(v720.includes('22'), '720p selector must retain format 22 option');

    const v1080 = ytService.buildFormatSelector('1080p', false);
    assert.ok(v1080.includes('1080'), '1080p selector must retain 1080 targeting');

    const v360 = ytService.buildFormatSelector('360p', false);
    assert.ok(v360.includes('18'), '360p selector must retain format 18 option');
  });

  it('Range Engine strictly rejects audio formats to prevent muxing audio into MP4 video', () => {
    assert.strictEqual(ytService.isRangeEngineEligible('mp3_best', 'audio'), false);
    assert.strictEqual(ytService.isRangeEngineEligible('audio', 'audio'), false);
    assert.strictEqual(ytService.isRangeEngineEligible(null, 'audio'), false);
    assert.strictEqual(ytService.isRangeEngineEligible('140', 'audio'), false);
  });

  it('buildMediaVaultFilename formats clean filename with .mp3 extension and 320kbps tag for audio', () => {
    const filename = ytService.buildMediaVaultFilename('G-Eazy & Halsey - Him & I', 'mp3_best', true, 'mp3');
    assert.ok(filename.endsWith('.mp3'), 'Audio filename must end in .mp3');
    assert.ok(filename.includes('320kbps'), 'Audio filename should include 320kbps quality tag');
    assert.ok(filename.startsWith('MediaVault_'), 'Filename must start with MediaVault_');
    assert.strictEqual(filename.includes('..'), false, 'Filename must be safe without path traversal');
  });

  it('FFmpeg binary exists and is accessible for transcoding', () => {
    const ffmpegPath = getFfmpegPath();
    assert.ok(ffmpegPath, 'FFmpeg binary path must be resolved');
    assert.ok(fs.existsSync(ffmpegPath), `FFmpeg binary must exist at ${ffmpegPath}`);
  });
});
