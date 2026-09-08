const express = require('express');
const router  = express.Router();
const fbService = require('../services/facebookService');
const { proxyDownload } = require('../services/downloader');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { isSafeUrl, isAllowedHost, sanitizeFilename } = require('../utils/security');

const allowedFBHosts = [
  'video.xx.fbcdn.net', 'fbcdn.net', 'fbsbx.com',
  'scontent.xx.fbcdn.net', 'scontent', 'facebook.com',
  'akamaihd.net', 'fb.watch', 'cdninstagram.com', 'instagram.com',
];

/**
 * GET /api/facebook/info?url=…
 * Returns Facebook video info + HD/SD download links
 */
router.get('/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url || !isSafeUrl(url)) {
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

  if (!url || !isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid media URL is required' });
  }

  if (!isAllowedHost(url, allowedFBHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const safeFilename = sanitizeFilename(filename, `mediavault_fb_${Date.now()}`);
  analyticsService.recordDownload({ platform: 'facebook', type: 'video', format: 'mp4', title: safeFilename, success: true });
  await proxyDownload(res, url, safeFilename);
});

/**
 * GET /api/facebook/download?url=…&filename=…
 * Allows direct GET attachment downloads from browser
 */
router.get('/download', downloadLimiter, async (req, res) => {
  const { url, filename } = req.query;

  if (!url || !isSafeUrl(url)) {
    return res.status(400).json({ error: 'Valid media URL is required' });
  }

  if (!isAllowedHost(url, allowedFBHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const safeFilename = sanitizeFilename(filename, `mediavault_fb_${Date.now()}`);
  analyticsService.recordDownload({ platform: 'facebook', type: 'video', format: 'mp4', title: safeFilename, success: true });
  await proxyDownload(res, url, safeFilename);
});

module.exports = router;
