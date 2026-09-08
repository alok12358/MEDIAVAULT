const express = require('express');
const router  = express.Router();
const fs      = require('fs');
const fbService = require('../services/facebookService');
const { proxyDownload } = require('../services/downloader');
const socialMediaService = require('../services/socialMediaService');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { isSafeUrl, isAllowedHost, sanitizeFilename } = require('../utils/security');

const allowedFBHosts = [
  'video.xx.fbcdn.net', 'fbcdn.net', 'fbsbx.com',
  'scontent.xx.fbcdn.net', 'scontent', 'facebook.com',
  'akamaihd.net', 'fb.watch', 'fb.me', 'cdninstagram.com', 'instagram.com',
];

/**
 * Handle streaming download for Facebook (either direct CDN proxy or ffmpeg merge)
 */
async function handleFBDownload(req, res, targetUrl, customFilename) {
  const query = req.query || {};
  const body = req.body || {};
  let url = (targetUrl || query.url || body.url || '').trim();
  const formatId = query.formatId || body.formatId || null;
  const type = (query.type || body.type || 'video').toLowerCase();

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }

  if (!isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid media URL is required' });
  }

  if (!isAllowedHost(url, allowedFBHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const rawFilename = customFilename || query.filename || body.filename || `mediavault_fb_${Date.now()}`;
  const safeFilename = sanitizeFilename(rawFilename, `mediavault_fb_${Date.now()}`);
  analyticsService.recordDownload({
    platform: 'facebook',
    type: type === 'audio' ? 'audio' : 'video',
    format: type === 'audio' ? 'mp3' : 'mp4',
    title: safeFilename,
    success: true
  });

  const isCDNStream = url.includes('fbcdn') || url.includes('fbsbx') || url.includes('akamaihd') || url.includes('scontent');

  // Fast direct stream: only if it's a direct CDN stream AND not requesting audio or specific formatId
  if (isCDNStream && type !== 'audio' && !formatId) {
    return await proxyDownload(res, url, safeFilename, req.headers);
  }

  // If audio, 1080p, or page URL, download & process with yt-dlp & ffmpeg
  try {
    const isAudio = type === 'audio';
    const dlResult = await socialMediaService.downloadSocialMedia(url, formatId, type);
    const ext = isAudio ? '.mp3' : '.mp4';

    let cleanBase = safeFilename.replace(/[^\x20-\x7E]/g, '').replace(/_+/g, '_').replace(/\.(mp4|mp3)$/i, '').trim();
    if (!cleanBase) cleanBase = `mediavault_fb_${Date.now()}`;
    const asciiFilename = `${cleanBase}${ext}`;
    const utf8Filename = `${safeFilename.replace(/\.(mp4|mp3)$/i, '')}${ext}`;

    const stat = fs.statSync(dlResult.filePath);

    res.setHeader('Content-Disposition', `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(utf8Filename)}`);
    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Accept-Ranges', 'bytes');

    const fileStream = fs.createReadStream(dlResult.filePath);
    fileStream.pipe(res);
    fileStream.on('close', () => { dlResult.cleanup(); });
    fileStream.on('error', () => { dlResult.cleanup(); });
  } catch (err) {
    console.error('[Facebook Route] Media processing failed:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to process Facebook download' });
    }
  }
}

/**
 * GET /api/facebook/info?url=…
 * Returns Facebook video info + HD/SD download links
 */
router.get('/info', anonLimiter, async (req, res) => {
  let { url } = req.query;

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Valid Facebook URL is required' });
  }

  url = url.trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }

  if (!isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid Facebook URL is required' });
  }

  if (!fbService.isFBUrl(url)) {
    return res.status(400).json({ error: 'Please provide a valid Facebook video URL' });
  }

  const result = await fbService.getFBVideoInfo(url);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  res.json(result);
});

/**
 * POST /api/facebook/download
 * Proxy-downloads a Facebook video via our server (avoids CORS)
 * Body: { url: string, filename?: string }
 */
router.post('/download', downloadLimiter, async (req, res) => {
  const { url, filename } = req.body;
  await handleFBDownload(req, res, url, filename);
});

/**
 * GET /api/facebook/download?url=…&filename=…
 * Allows direct GET attachment downloads from browser
 */
router.get('/download', downloadLimiter, async (req, res) => {
  const { url, filename } = req.query;
  await handleFBDownload(req, res, url, filename);
});

module.exports = router;
