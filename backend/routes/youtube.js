const express = require('express');
const router  = express.Router();
const fs      = require('fs');
const ytService = require('../services/youtubeService');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { sanitizeFilename, sanitizeFormatId, sanitizeMediaType, isSafeUrl } = require('../utils/security');
const { downloadLogger } = require('../middleware/downloadLogger');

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

  const cleanUrl = ytService.canonicalizeYouTubeUrl ? ytService.canonicalizeYouTubeUrl(url) : url.trim();

  if (!isSafeUrl(cleanUrl)) return res.status(400).json({ error: 'Valid YouTube URL is required' });
  if (!ytService.isYouTubeUrl(cleanUrl)) return res.status(400).json({ error: 'Please provide a valid YouTube video URL' });

  const result = await ytService.getVideoInfo(cleanUrl);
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
router.get('/download', downloadLimiter, downloadLogger({ platform: 'youtube' }), async (req, res) => {
  let { url, formatId, type, title } = req.query;
  if (!url) return res.status(400).json({ error: 'Valid YouTube URL is required' });

  const cleanUrl = ytService.canonicalizeYouTubeUrl ? ytService.canonicalizeYouTubeUrl(url) : url.trim();

  if (!isSafeUrl(cleanUrl) || !ytService.isYouTubeUrl(cleanUrl)) {
    return res.status(400).json({ error: 'Valid YouTube URL is required' });
  }

  url = cleanUrl;

  // Prevent socket timeouts on long videos (1-2 hours)
  if (req.setTimeout) req.setTimeout(0);
  if (res.setTimeout) res.setTimeout(0);

  const safeType = sanitizeMediaType(type);
  const safeFormatId = sanitizeFormatId(formatId);
  const isAudio = safeType === 'audio' || safeFormatId === 'mp3_best';
  const defaultFallback = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  const cleanTitle = sanitizeFilename(title, defaultFallback);
  const is4K = !isAudio && safeFormatId && (safeFormatId.includes('2160') || safeFormatId.includes('4k') || safeFormatId.includes('1440') || safeFormatId.includes('2k'));
  const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');

  // Format filename strictly as requested: MediaVault_<Title>_<Quality>.<ext>
  const filename = ytService.buildMediaVaultFilename
    ? ytService.buildMediaVaultFilename(cleanTitle, safeFormatId, isAudio, ext)
    : `MediaVault_${cleanTitle}.${ext}`;

  analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: ext, title: filename, success: true });

  // Support controlled canary test via &rangeFetch=1 or &engine=range
  const rangeFetch = req.query.rangeFetch === 'true' || req.query.rangeFetch === '1' || req.query.engine === 'range';

  // 1. PRIMARY PIPELINE: Live Fragmented Stream (zero TTFB disk write)
  // Range-fetch engine (for 720p/1080p) or standard live ffmpeg stream
  try {
    console.log(`[YouTube Download] ⚡ Streaming live (${safeFormatId || 'default'}) → client: ${filename} (rangeFetch: ${rangeFetch})`);
    await ytService.streamMediaToResponse(url, safeFormatId, safeType, res, filename, { rangeFetch });
    return;
  } catch (streamErr) {
    console.warn('[YouTube Download] Live stream failed:', streamErr.message);
    if (res.headersSent) return; // already streaming — can't fall back
  }

  // 2. FALLBACK PIPELINE: High-Speed Parallel Download + Faststart MP4 Muxing
  // Used only when the live stream path fails (e.g. BotGuard blocks yt-dlp stdout).
  // Merges video & audio into genuine MP4 with seekable moov headers (+faststart).
  // Guarantees 100% playback compatibility on all Android, iPhone, Windows, Mac, and WhatsApp players.
  try {
    console.log(`[YouTube Download] Fallback: disk download for ${safeFormatId || 'default'} (${filename})...`);
    const downloaded = await ytService.downloadToTempFile(url, safeFormatId, safeType);
    const stat = fs.statSync(downloaded.filePath);
    const fileExt = downloaded.ext || (isAudio ? 'mp3' : (downloaded.filePath.endsWith('.mkv') ? 'mkv' : 'mp4'));
    const finalFilename = ytService.buildMediaVaultFilename
      ? ytService.buildMediaVaultFilename(cleanTitle, safeFormatId, isAudio, fileExt)
      : `MediaVault_${cleanTitle}.${fileExt}`;
    const ct = isAudio ? 'audio/mpeg' : (fileExt === 'mkv' ? 'video/x-matroska' : 'video/mp4');

    const encodedFilename = encodeURIComponent(finalFilename).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    const asciiFilename = finalFilename.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/_+/g, '_');

    res.writeHead(200, {
      'Content-Type': ct,
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
      'Accept-Ranges': 'bytes',
      'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache, no-transform',
    });
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const fileStream = fs.createReadStream(downloaded.filePath);
    let cleaned = false;
    const safeCleanup = () => {
      if (!cleaned) {
        cleaned = true;
        try { downloaded.cleanup(); } catch (_) {}
      }
    };
    fileStream.pipe(res);
    fileStream.on('close', safeCleanup);
    fileStream.on('error', safeCleanup);
    res.on('finish', safeCleanup);
    res.on('close', safeCleanup);
    return;
  } catch (dlErr) {
    console.warn('[YouTube Download] Disk fallback also failed:', dlErr.message);
    if (res.headersSent) return;
  }

  // 3. TERTIARY FALLBACK: Pure JS ytdl-core fallback for audio if available
  if (isAudio && ytService.fallbackStreamYtdlCore && ytService.fallbackStreamYtdlCore(url, true, res, filename)) {
    return;
  }

  if (!res.headersSent) {
    res.status(500).json({
      error: 'Failed to process media. Please check the URL or try another quality format.',
    });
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
