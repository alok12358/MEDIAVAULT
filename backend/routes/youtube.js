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

  const safeType = sanitizeMediaType(type);
  const safeFormatId = sanitizeFormatId(formatId);
  const isAudio = safeType === 'audio' || safeFormatId === 'mp3_best';
  const defaultFallback = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  const cleanTitle = sanitizeFilename(title, defaultFallback);

  // For ALL video resolutions (4K, 2K, 1080p, 720p, 480p, 360p), separate high-res video and audio tracks
  // MUST be merged by ffmpeg into an MP4 file so the user receives pristine quality without streaming errors!
  if (!isAudio) {
    try {
      analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: 'mp4', title: cleanTitle, success: true });
      const downloaded = await ytService.downloadToTempFile(url, safeFormatId, safeType);
      const fileExt = downloaded.ext || (downloaded.filePath && downloaded.filePath.endsWith('.mkv') ? 'mkv' : (downloaded.filePath && downloaded.filePath.endsWith('.webm') ? 'webm' : 'mp4'));
      const finalFilename = `${cleanTitle}.${fileExt}`;
      const ct = fileExt === 'mkv' ? 'video/x-matroska' : (fileExt === 'webm' ? 'video/webm' : 'video/mp4');
      res.setHeader('Content-Type', ct);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
      return res.download(downloaded.filePath, finalFilename, (err) => {
        downloaded.cleanup();
      });
    } catch (hdErr) {
      console.warn('[YouTube Download] Video temp merge failed, trying stream fallback...', hdErr.message);
    }
  }

  // Instant Zero-Wait Direct Streaming Pipeline for audio
  const ext = isAudio ? 'mp3' : 'mp4';
  const filename = `${cleanTitle}.${ext}`;

  try {
    analyticsService.recordDownload({ platform: 'youtube', type: safeType, format: ext, title: cleanTitle, success: true });
    await ytService.streamMediaToResponse(url, safeFormatId, safeType, res, filename);
  } catch (streamErr) {
    console.warn('[YouTube Download] Live stream pipeline failed or aborted:', streamErr.message);

    if (res.headersSent) return;

    if (isAudio && ytService.fallbackStreamYtdlCore && ytService.fallbackStreamYtdlCore(url, true, res, filename)) {
      return;
    }

    console.log('[YouTube Download] Falling back to server temp pipeline...');
    try {
      const downloaded = await ytService.downloadToTempFile(url, safeFormatId, safeType);
      const fileExt = downloaded.ext || (isAudio ? 'mp3' : 'mp4');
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
      console.error('[YouTube Download] Fallback processing failed:', fallbackErr.message);
      if (!res.headersSent) {
        res.status(500).json({
          error: 'Failed to process media. Please check the URL or try another quality format.',
          details: fallbackErr.message,
        });
      }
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
