const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/stories/:username
 * Returns active stories via the secondary API (free).
 * The secondary API needs a numeric user_id, so we resolve it first.
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  const result = await instagramAPI.getStories(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  // Secondary API returns array directly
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
