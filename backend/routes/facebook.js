const express = require('express');
const router  = express.Router();
const fs      = require('fs');
const fbService = require('../services/facebookService');
const { proxyDownload } = require('../services/downloader');
const socialMediaService = require('../services/socialMediaService');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { isSafeUrl, isAllowedHost, sanitizeFilename, sanitizeFormatId } = require('../utils/security');

const allowedFBHosts = [
  'video.xx.fbcdn.net', 'fbcdn.net', 'fbsbx.com',
  'scontent.xx.fbcdn.net', 'scontent', 'facebook.com',
  'akamaihd.net', 'fb.watch', 'fb.me', 'cdninstagram.com', 'instagram.com',
];

/**
 * Handle streaming download for Facebook (either direct CDN proxy or ffmpeg merge)
 */
async function handleFBDownload(req, res, targetUrl, customFilename) {
  const query = req ? req.query || {} : {};
  const body = req ? req.body || {} : {};
  const rawUrl = targetUrl || query.url || body.url;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return res.status(400).json({error:'Valid Facebook URL is required'});
  let url = rawUrl.trim();
  const formatId = sanitizeFormatId(query.formatId || body.formatId);
  const requestedType = query.type || body.type;
  const type = typeof requestedType === 'string' ? requestedType.toLowerCase() : 'video';

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }

  if (!isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid media URL is required' });
  }

  if (!isAllowedHost(url, allowedFBHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const isAudio = type === 'audio';
  const isImage = type === 'image' || type === 'photo' || url.includes('.jpg') || url.includes('.jpeg') || url.includes('.png');
  const ext = isAudio ? '.mp3' : (isImage ? '.jpg' : '.mp4');

  const rawFilename = customFilename || query.filename || body.filename || '';
  const safeFilename = fbService.buildMediaVaultFBFilename
    ? fbService.buildMediaVaultFBFilename(rawFilename, formatId || (isImage ? 'Photo' : 'HD'), type)
    : `MediaVault_FB_${Date.now()}${ext}`;

  analyticsService.recordDownload({
    platform: 'facebook',
    type: isAudio ? 'audio' : (isImage ? 'image' : 'video'),
    format: isAudio ? 'mp3' : (isImage ? 'jpg' : 'mp4'),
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
    const dlResult = await socialMediaService.downloadSocialMedia(url, formatId, type);

    let cleanBase = safeFilename.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/\.(mp4|mp3|jpg)$/i, '').trim();
    if (!cleanBase) cleanBase = `MediaVault_FB_${Date.now()}`;
    const asciiFilename = `${cleanBase}${ext}`;
    const encodedFilename = encodeURIComponent(safeFilename).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

    const stat = fs.statSync(dlResult.filePath);

    res.writeHead(200, {
      'Content-Disposition': `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
      'Content-Type': isAudio ? 'audio/mpeg' : (isImage ? 'image/jpeg' : 'video/mp4'),
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'X-Accel-Buffering': 'no',
      'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length',
    });
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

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

  if (!isAllowedHost(url, ['facebook.com','fb.com','fb.watch','fb.me']) || !fbService.isFBUrl(url)) {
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
