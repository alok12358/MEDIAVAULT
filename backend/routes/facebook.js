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
  let url = (targetUrl || '').trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }

  if (!isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid media URL is required' });
  }

  if (!isAllowedHost(url, allowedFBHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const safeFilename = sanitizeFilename(customFilename, `mediavault_fb_${Date.now()}`);
  analyticsService.recordDownload({ platform: 'facebook', type: 'video', format: 'mp4', title: safeFilename, success: true });

  const isCDNStream = url.includes('fbcdn') || url.includes('fbsbx') || url.includes('akamaihd') || url.includes('scontent');

  if (isCDNStream) {
    return await proxyDownload(res, url, safeFilename, req.headers);
  }

  // If it's a page URL (e.g. facebook.com/reel/...) download & merge with ffmpeg
  try {
    const dlResult = await socialMediaService.downloadSocialMedia(url, null, 'video');
    const finalName = safeFilename.endsWith('.mp4') ? safeFilename : `${safeFilename}.mp4`;
    const stat = fs.statSync(dlResult.filePath);

    res.setHeader('Content-Disposition', `attachment; filename="${finalName}"; filename*=UTF-8''${encodeURIComponent(finalName)}`);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Accept-Ranges', 'bytes');

    const fileStream = fs.createReadStream(dlResult.filePath);
    fileStream.pipe(res);
    fileStream.on('close', () => { dlResult.cleanup(); });
    fileStream.on('error', () => { dlResult.cleanup(); });
  } catch (err) {
    console.error('[Facebook Route] Fallback merge failed:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to process Facebook video download' });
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
