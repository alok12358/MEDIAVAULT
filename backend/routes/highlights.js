const express = require('express');
const router = express.Router();
const freeScraper = require('../services/freeInstagramScraper');
const instagramAPI = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');

router.get('/items/:highlightId', anonLimiter, async (req, res) => {
  const { highlightId } = req.params;
  const cleanHighlightId = String(highlightId || '').replace(/^highlight:/, '').trim();
  let freeRes = null;

  try {
    freeRes = await freeScraper.scrapeHighlightItems(cleanHighlightId);
    if (freeRes && freeRes.success) {
      const stories = freeRes.stories || [];
      const shouldTryApiFallback = stories.length === 0 && freeRes.requiresLogin;
      if (!shouldTryApiFallback) {
        return res.json({
          success: true,
          stories,
          count: stories.length,
          requiresLogin: freeRes.requiresLogin || false,
          message: freeRes.message || ''
        });
      }
    }
  } catch (err) {
    console.warn('[Highlight Items] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getHighlightItems(cleanHighlightId);
  if (!result.success) {
    if (freeRes && freeRes.success) {
      return res.json({
        success: true,
        stories: freeRes.stories || [],
        count: (freeRes.stories || []).length,
        requiresLogin: freeRes.requiresLogin || false,
        message: freeRes.message || ''
      });
    }
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data;
  const items = raw?.items || (Array.isArray(raw) ? raw : []);
  const stories = items.map((item) => ({
    id: String(item.id || item.pk),
    type: item.media_type === 2 ? 'video' : 'image',
    url: item.video_versions?.[0]?.url || item.image_versions2?.candidates?.[0]?.url || '',
    thumbnailUrl: item.image_versions2?.candidates?.[0]?.url || '',
    timestamp: item.taken_at,
    duration: item.video_duration || null,
    isVideo: item.media_type === 2,
  }));

  res.json({ success: true, stories, count: stories.length });
});

/**
 * GET /api/highlights/:username
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  let freeRes = null;

  try {
    freeRes = await freeScraper.scrapeHighlights(cleanUsername);
    if (freeRes && freeRes.success) {
      const highlights = freeRes.highlights || [];
      const shouldTryApiFallback =
        highlights.length === 0 &&
        freeRes.requiresLogin &&
        !freeRes.isPrivate &&
        !freeRes.isRestricted;

      if (!shouldTryApiFallback) {
        return res.json({
          success: true,
          highlights,
          count: highlights.length,
          requiresLogin: freeRes.requiresLogin || false,
          isPrivate: freeRes.isPrivate || false,
          isRestricted: freeRes.isRestricted || false,
          message: freeRes.message || ''
        });
      }
    }
  } catch (err) {
    console.warn('[Highlights] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getHighlights(cleanUsername);
  if (!result.success) {
    if (freeRes && freeRes.success) {
      return res.json({
        success: true,
        highlights: freeRes.highlights || [],
        count: (freeRes.highlights || []).length,
        requiresLogin: freeRes.requiresLogin || false,
        isPrivate: freeRes.isPrivate || false,
        isRestricted: freeRes.isRestricted || false,
        message: freeRes.message || ''
      });
    }
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data;
  const items = raw?.tray || raw?.items || (Array.isArray(raw) ? raw : []);
  const highlights = items.map((item) => ({
    id: (item.id || item.pk || '').toString().replace('highlight:', ''),
    title: item.title,
    coverUrl: item.cover_media?.cropped_image_version?.url
      || item.cover_media_cropped_thumbnail?.url
      || item.cover_image_version2?.url || '',
    itemCount: item.media_count || 0,
  }));
  return res.json({ success: true, highlights, count: highlights.length });
});

module.exports = router;
