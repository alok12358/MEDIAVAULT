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
    const clients = ['android', 'ios', 'mweb', 'web', 'tv', 'web_safari', 'default'];
    const results = {};
    for (const c of clients) {
      const clientArgs = [
        '--dump-json',
        '--no-playlist',
        '--no-warnings',
        '--socket-timeout', '10',
        ...(ytService.getProxyArgs ? ytService.getProxyArgs() : []),
        ...(c !== 'default' ? ['--extractor-args', `youtube:player_client=${c}`] : []),
        ...(cookiesFile && require('fs').existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
        testUrl
      ];
      const res = spawnSync(ytPath, clientArgs);
      results[c] = {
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

  // Prevent socket timeouts on long videos (1-2 hours)
  if (req.setTimeout) req.setTimeout(3600000);
  if (res.setTimeout) res.setTimeout(3600000);

  const safeType = sanitizeMediaType(type);
  const safeFormatId = sanitizeFormatId(formatId);
  const isAudio = safeType === 'audio' || safeFormatId === 'mp3_best';
  const defaultFallback = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  const cleanTitle = sanitizeFilename(title, defaultFallback);
  const is4K = !isAudio && safeFormatId && (safeFormatId.includes('2160') || safeFormatId.includes('4k') || safeFormatId.includes('1440') || safeFormatId.includes('2k'));
  const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
  const filename = `${cleanTitle}.${ext}`;

  analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: ext, title: cleanTitle, success: true });

  // 1. FAST-PATH: Instant Zero-Wait Direct Streaming
  // For Audio, Instant/Fast progressive video (360p, 720p instant, itag 18/22):
  // Stream directly to browser chunk-by-chunk so download starts IMMEDIATELY in 1 second!
  const isInstantStreamable = (
    safeType === 'instant' ||
    safeFormatId === '720p_instant' ||
    safeFormatId === '360p_instant' ||
    safeFormatId === '360p' ||
    safeFormatId === '720p' ||
    safeFormatId === '18' ||
    safeFormatId === '22' ||
    isAudio
  );

  if (isInstantStreamable) {
    try {
      console.log(`[YouTube Download] ⚡ Starting zero-wait direct stream for ${safeFormatId || 'default'} (${filename})...`);
      await ytService.streamMediaToResponse(url, safeFormatId, safeType, res, filename);
      return;
    } catch (streamErr) {
      console.warn('[YouTube Download] Direct stream pipeline completed or fell back:', streamErr.message);
      if (res.headersSent) return;
    }
  }

  // 2. Pure JS ytdl-core fallback for audio if available
  if (isAudio && ytService.fallbackStreamYtdlCore && ytService.fallbackStreamYtdlCore(url, true, res, filename)) {
    return;
  }

  // 3. For High-Resolution Merged formats (1080p Full HD, 1440p 2K, 2160p 4K, 480p, 720p):
  // Download video + audio tracks and merge with ffmpeg directly to temp file, then deliver via res.download()
  console.log(`[YouTube Download] 🎬 Processing high-quality merged media for ${safeFormatId || 'default'} (${filename})...`);
  try {
    const downloaded = await ytService.downloadToTempFile(url, safeFormatId, safeType);
    const fileExt = downloaded.ext || (isAudio ? 'mp3' : (downloaded.filePath && downloaded.filePath.endsWith('.mkv') ? 'mkv' : 'mp4'));
    const finalFilename = `${cleanTitle}.${fileExt}`;
    const ct = isAudio ? 'audio/mpeg' : (fileExt === 'mkv' ? 'video/x-matroska' : 'video/mp4');
    res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    res.download(downloaded.filePath, finalFilename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Download failed during transfer' });
      }
    });
  } catch (fallbackErr) {
    console.error('[YouTube Download] Temp download pipeline failed:', fallbackErr.message);
    if (!res.headersSent) {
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
