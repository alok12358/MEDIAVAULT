const express = require('express');
const router = express.Router();
const freeScraper = require('../services/freeInstagramScraper');
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/stories/:username
 * Returns active stories with 100% Free Scraper (anonymous viewer)
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();
  let freeRes = null;

  // Method 1: Free Scraper
  try {
    freeRes = await freeScraper.scrapeStories(cleanUsername);
    if (freeRes.success) {
      const hasStories = Array.isArray(freeRes.stories) && freeRes.stories.length > 0;
      const shouldTryApiFallback =
        !hasStories &&
        freeRes.requiresLogin &&
        !freeRes.isPrivate &&
        !freeRes.isRestricted;

      if (!shouldTryApiFallback) {
      // Pass through ALL fields including requiresLogin, message, isPrivate, isRestricted
        return res.json({
          success: true,
          stories: freeRes.stories || [],
          count: (freeRes.stories || []).length,
          requiresLogin: freeRes.requiresLogin || false,
          isPrivate: freeRes.isPrivate || false,
          isRestricted: freeRes.isRestricted || false,
          message: freeRes.message || ''
        });
      }
    }
  } catch (err) {
    console.warn('[Stories] Free scraper failed:', err.message);
  }

  // Method 2: Fallback to instagramAPI
  const result = await instagramAPI.getStories(cleanUsername);

  if (!result.success) {
    if (freeRes && freeRes.success) {
      return res.json({
        success: true,
        stories: freeRes.stories || [],
        count: (freeRes.stories || []).length,
        requiresLogin: freeRes.requiresLogin || false,
        isPrivate: freeRes.isPrivate || false,
        isRestricted: freeRes.isRestricted || false,
        message: freeRes.message || ''
      });
    }
    return res.status(result.code || 500).json({ error: result.error });
  }

  const items = Array.isArray(result.data) ? result.data
              : (result.data?.items || result.data?.reels || []);

  const stories = items.map((item) => ({
    id:           String(item.id || item.pk),
    type:         item.media_type === 2 ? 'video' : 'image',
    url:          item.video_versions?.[0]?.url
                  || item.image_versions2?.candidates?.[0]?.url
                  || item.display_url || '',
    thumbnailUrl: item.image_versions2?.candidates?.[0]?.url
                  || item.display_url || '',
    timestamp:    item.taken_at || item.device_timestamp,
    expiresAt:    item.expiring_at,
    duration:     item.video_duration || null,
    isVideo:      item.media_type === 2,
  }));

  res.json({ success: true, stories, count: stories.length });
});

module.exports = router;
