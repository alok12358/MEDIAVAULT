const express = require('express');
const router  = express.Router();
const ytService = require('../services/youtubeService');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { sanitizeFilename, sanitizeFormatId, sanitizeMediaType, isSafeUrl } = require('../utils/security');

/**
 * GET /api/youtube/diagnostics
 */
router.get('/diagnostics', async (req, res) => {
  const { getYtDlpPathSync, getFfmpegPath } = require('../utils/binManager');
  const cookiesFile = ytService.resolveCookiesFile ? ytService.resolveCookiesFile() : null;
  const ytPath = getYtDlpPathSync();
  const ffmpegPath = getFfmpegPath();

  let ytVersion = null;
  let ytCheckError = null;
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync(ytPath, ['--version']);
    ytVersion = r.stdout.toString().trim() || null;
    if (r.status !== 0) ytCheckError = r.stderr.toString();
  } catch (e) {
    ytCheckError = e.message;
  }

  let testResult = null;
  try {
    const testUrl = req.query.url || 'https://www.youtube.com/watch?v=IEnCPUOl2UM';
    const { spawnSync } = require('child_process');
    const tests = [
      { name: 'warp_embedded_android', args: [...(ytService.getProxyArgs ? ytService.getProxyArgs(true) : []), '--extractor-args', 'youtube:player_client=web_embedded,android'] },
      { name: 'warp_android_web', args: [...(ytService.getProxyArgs ? ytService.getProxyArgs(true) : []), '--extractor-args', 'youtube:player_client=android,web'] },
      { name: 'direct_embedded_android', args: ['--extractor-args', 'youtube:player_client=web_embedded,android'] },
    ];
    if (cookiesFile && require('fs').existsSync(cookiesFile)) {
      tests.push({ name: 'with_cookies', args: ['--cookies', cookiesFile, '--extractor-args', 'youtube:player_client=android,web'] });
    }
    const results = {};
    for (const t of tests) {
      const clientArgs = [
        '--dump-json',
        '--no-playlist',
        '--no-warnings',
        '--js-runtimes', 'node',
        '--socket-timeout', '10',
        ...t.args,
        testUrl
      ];
      const res = spawnSync(ytPath, clientArgs);
      results[t.name] = {
        exitCode: res.status,
        stdoutLen: res.stdout.toString().length,
        stderr: res.stderr.toString().split('\n')[0]
      };
    }
    testResult = results;
  } catch (e) {
    testResult = { error: e.message };
  }

  res.json({
    platform: process.platform,
    nodeVersion: process.version,
    nodeExecPath: process.execPath,
    ytPath,
    ytVersion,
    ytCheckError,
    ffmpegPath,
    cookiesFile,
    cookiesExists: cookiesFile ? require('fs').existsSync(cookiesFile) : false,
    cookiesSize: cookiesFile && require('fs').existsSync(cookiesFile) ? require('fs').statSync(cookiesFile).size : 0,
    hasEnvCookies: !!process.env.YOUTUBE_COOKIES,
    envCookiesLen: process.env.YOUTUBE_COOKIES ? process.env.YOUTUBE_COOKIES.length : 0,
    testResult,
  });
});

/**
 * GET /api/youtube/info?url=…
 */
router.get('/info', anonLimiter, async (req, res) => {
  let { url } = req.query;
  if (!url) return res.status(400).json({ error: 'Valid YouTube URL is required' });
  url = url.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  if (!isSafeUrl(url)) return res.status(400).json({ error: 'Valid YouTube URL is required' });
  if (!ytService.isYouTubeUrl(url)) return res.status(400).json({ error: 'Please provide a valid YouTube video URL' });

  const result = await ytService.getVideoInfo(url);
  if (!result.success) {
    return res.status(result.code || 500).json({
      error: result.error,
      rawError: result.rawError,
    });
  }

  res.json(result);
});

/**
 * GET /api/youtube/download?url=…&formatId=…&type=video|audio&title=…
 */
router.get('/download', downloadLimiter, async (req, res) => {
  let { url, formatId, type, title } = req.query;
  if (!url) return res.status(400).json({ error: 'Valid YouTube URL is required' });
  url = url.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  if (!isSafeUrl(url) || !ytService.isYouTubeUrl(url)) {
    return res.status(400).json({ error: 'Valid YouTube URL is required' });
  }

  const safeType = sanitizeMediaType(type);
  const safeFormatId = sanitizeFormatId(formatId);
  const isAudio = safeType === 'audio' || safeFormatId === 'mp3_best';
  const defaultFallback = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  const cleanTitle = sanitizeFilename(title, defaultFallback);

  const ext = isAudio ? 'mp3' : 'mp4';
  const filename = `${cleanTitle}.${ext}`;
  const is4K = !isAudio && safeFormatId && (
    String(safeFormatId).includes('2160') ||
    String(safeFormatId).toLowerCase().includes('4k') ||
    String(safeFormatId).includes('1440') ||
    String(safeFormatId).toLowerCase().includes('2k')
  );

  // ── AUDIO ONLY: Stream-first (MP3 stdout streaming, instant start) ──
  if (isAudio) {
    try {
      analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: 'mp3', title: cleanTitle, success: true });
      await ytService.streamMediaToResponse(url, safeFormatId, safeType, res, filename);
      return;
    } catch (streamErr) {
      console.warn('[YouTube Download] Audio stream pipeline failed, falling back to temp file:', streamErr.message);
      if (res.headersSent) return;
    }
  }

  // ── ALL VIDEO RESOLUTIONS (4K, 2K, 1080p, 720p, 480p, 360p): Reliable Temp-file Merge to MP4 ──
  // MP4 container CANNOT be streamed to stdout (requires moov atom seek).
  // Must download fully to disk, then transfer. This is the ONLY reliable path for MP4.
  try {
    analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: ext, title: cleanTitle, success: true });
    const downloaded = await ytService.downloadToTempFile(url, safeFormatId, safeType);
    const fileExt = downloaded.ext || (isAudio ? 'mp3' : 'mp4');
    const finalFilename = `${cleanTitle}.${fileExt}`;
    const ct = isAudio ? 'audio/mpeg' : (fileExt === 'mkv' ? 'video/x-matroska' : (fileExt === 'webm' ? 'video/webm' : 'video/mp4'));
    res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    return res.download(downloaded.filePath, finalFilename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Download failed during transfer' });
      }
    });
  } catch (fallbackErr) {
    console.error('[YouTube Download] Download failed:', fallbackErr.message);
    if (!res.headersSent) {
      if (ytService.fallbackStreamYtdlCore && ytService.fallbackStreamYtdlCore(url, isAudio, res, filename)) {
        return;
      }
      res.status(500).json({
        error: 'Failed to process media. Please check the URL or try another quality format.',
        details: fallbackErr.message,
      });
    }
  }
});

/**
 * GET /api/youtube/thumbnail?videoId=...&quality=maxresdefault|sddefault|hqdefault|mqdefault|default
 */
router.get('/thumbnail', async (req, res) => {
  const { videoId, quality } = req.query;
  if (!videoId || !/^[a-zA-Z0-9_-]{6,16}$/.test(videoId)) {
    return res.status(400).json({ error: 'Valid videoId is required' });
  }

  const validQualities = new Set(['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault', 'default']);
  const safeQuality = validQualities.has(quality) ? quality : 'maxresdefault';

  const candidates = [
    `https://i.ytimg.com/vi/${videoId}/${safeQuality}.jpg`,
    `https://img.youtube.com/vi/${videoId}/${safeQuality}.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/default.jpg`,
  ];

  const uniqueCandidates = [...new Set(candidates)];

  for (const thumbUrl of uniqueCandidates) {
    try {
      const response = await fetch(thumbUrl);
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > 2000) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Content-Disposition', `attachment; filename="thumbnail_${videoId}_${safeQuality}.jpg"`);
          return res.send(Buffer.from(buffer));
        }
      }
    } catch (_) {}
  }

  res.status(404).json({ error: 'Thumbnail not found' });
});

module.exports = router;
