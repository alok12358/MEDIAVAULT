const express = require('express');
const router  = express.Router();
const socialService = require('../services/socialMediaService');
const analyticsService = require('../services/analyticsService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { isSafeUrl, sanitizeFilename, sanitizeFormatId, sanitizeMediaType } = require('../utils/security');

function detectPlatform(url) {
  const u = (url || '').toLowerCase();
  if (u.includes('tiktok.com')) return 'tiktok';
  if (u.includes('facebook.com') || u.includes('fb.watch') || u.includes('fb.com')) return 'facebook';
  if (u.includes('twitter.com') || u.includes('x.com')) return 'twitter';
  if (u.includes('pinterest.com') || u.includes('pin.it')) return 'pinterest';
  if (u.includes('instagram.com')) return 'instagram';
  return 'other';
}

/**
 * GET /api/social/info?url=…
 * Extracts video/media info from TikTok, Twitter/X, Pinterest, etc.
 */
router.get('/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url || !isSafeUrl(url)) {
    return res.status(400).json({ error: 'A valid public media URL is required' });
  }

  try {
    const result = await socialService.getSocialVideoInfo(url);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    console.error('[Social Route Error]', err);
    res.status(500).json({ error: 'Failed to process media request' });
  }
});

/**
 * GET /api/social/download?url=…&formatId=…&type=video|audio&title=…
 */
router.get('/download', downloadLimiter, async (req, res) => {
  const { url, formatId, type, title } = req.query;

  if (!url || !isSafeUrl(url)) {
    return res.status(400).json({ error: 'A valid public media URL is required' });
  }

  const safeType = sanitizeMediaType(type);
  const safeFormatId = sanitizeFormatId(formatId);
  const isAudio = safeType === 'audio';
  const ext = isAudio ? 'mp3' : 'mp4';
  const cleanTitle = sanitizeFilename(title, 'MediaVault_Media');
  const filename = `${cleanTitle}.${ext}`;

  try {
    const downloaded = await socialService.downloadSocialMedia(url, safeFormatId, safeType);

    analyticsService.recordDownload({
      platform: detectPlatform(url),
      type: safeType,
      format: ext,
      title: cleanTitle,
      success: true
    });

    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');

    res.download(downloaded.filePath, filename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Download transfer failed' });
      }
    });

  } catch (err) {
    console.error('[Social Download Error]:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download media. Please try again.' });
    }
  }
});

module.exports = router;
