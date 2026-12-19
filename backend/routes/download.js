const express = require('express');
const router = express.Router();
const { proxyDownload, getMediaInfo } = require('../services/downloader');
const { downloadLimiter } = require('../middleware/rateLimit');
const { optionalAuth } = require('../middleware/auth');
const { isAllowedHost, sanitizeFilename } = require('../utils/security');

const allowedHosts = [
  'instagram.com', 'cdninstagram.com', 'scontent.cdninstagram.com',
  'video.cdninstagram.com', 'scontent', 'instagram', 'fbcdn.net',
  'fbsbx.com', 'lookaside.fbsbx.com', 'tiktokcdn.com', 'twimg.com',
  'pinimg.com', 'googlevideo.com', 'rapidapi.com', 'akamaized.net',
  'cloudfront.net', 'byteoversea.com', 'ibytedtos.com'
];

/**
 * GET /api/download?url=...&filename=...
 * Direct stream download for mobile browsers and native link triggers
 */
router.get('/', downloadLimiter, optionalAuth, async (req, res) => {
  const { url, filename } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Media URL is required' });
  }

  if (!isAllowedHost(url, allowedHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const cleanFilename = sanitizeFilename(filename, `mediavault_${Date.now()}`);
  await proxyDownload(res, url, cleanFilename, req.headers);
});

/**
 * POST /api/download
 * Proxy download a media file from CDN
 * Body: { url: string, filename?: string }
 */
router.post('/', downloadLimiter, optionalAuth, async (req, res) => {
  const { url, filename } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'Media URL is required' });
  }

  if (!isAllowedHost(url, allowedHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const cleanFilename = sanitizeFilename(filename, `mediavault_${Date.now()}`);
  await proxyDownload(res, url, cleanFilename, req.headers);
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

  if (!isAllowedHost(url, allowedHosts)) {
    return res.status(403).json({ error: 'Access to this host is not permitted' });
  }

  const info = await getMediaInfo(url);
  res.json({ success: true, ...info });
});

module.exports = router;
