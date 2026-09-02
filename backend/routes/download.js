const express = require('express');
const router = express.Router();
const { proxyDownload, getMediaInfo } = require('../services/downloader');
const { downloadLimiter } = require('../middleware/rateLimit');
const { optionalAuth } = require('../middleware/auth');

/**
 * POST /api/download
 * Proxy download a media file from Instagram CDN
 * Body: { url: string, filename?: string }
 */
router.post('/', downloadLimiter, optionalAuth, async (req, res) => {
  const { url, filename } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'Media URL is required' });
  }

  // Basic validation — must be a valid URL from Instagram CDN
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return res.status(400).json({ error: 'Invalid URL format' });
  }

  const allowedHosts = [
    'instagram.com', 'cdninstagram.com', 'scontent.cdninstagram.com',
    'video.cdninstagram.com', 'scontent-', 'instagram', 'fbcdn.net',
    'fbsbx.com', 'lookaside.fbsbx.com'
  ];

  const isAllowed = allowedHosts.some(host => parsedUrl.hostname.includes(host));
  if (!isAllowed) {
    return res.status(403).json({ error: 'Only Instagram media URLs are allowed' });
  }

  await proxyDownload(res, url, filename || `instávault_${Date.now()}`);
});

/**
 * POST /api/download/info
 * Get file info without downloading
 * Body: { url: string }
 */
router.post('/info', downloadLimiter, async (req, res) => {
  const { url } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'URL is required' });
  }

  const info = await getMediaInfo(url);
  res.json({ success: true, ...info });
});

module.exports = router;
