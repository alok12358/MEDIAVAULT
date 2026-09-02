const express = require('express');
const router  = express.Router();
const fbService = require('../services/facebookService');
const { proxyDownload } = require('../services/downloader');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/facebook/info?url=…
 * Returns Facebook video info + HD/SD download links
 */
router.get('/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Facebook URL is required' });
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

  if (!url) {
    return res.status(400).json({ error: 'Media URL is required' });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return res.status(400).json({ error: 'Invalid URL format' });
  }

  // Only allow Facebook CDN URLs
  const allowedHosts = [
    'video.xx.fbcdn.net', 'video-', 'fbcdn.net', 'fbsbx.com',
    'scontent.xx.fbcdn.net', 'scontent', 'facebook.com',
  ];
  const isAllowed = allowedHosts.some(h => parsedUrl.hostname.includes(h));

  if (!isAllowed) {
    return res.status(403).json({ error: 'Only Facebook media URLs are allowed' });
  }

  await proxyDownload(res, url, filename || `mediavault_fb_${Date.now()}`);
});

module.exports = router;
