const express = require('express');
const router = express.Router();
const freeScraper = require('../services/freeInstagramScraper');
const instagramAPI = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * ═══════════════════════════════════════════════════════════════
 * routes/highlights.js — Instagram Highlights Route
 *
 * STATUS: DEFERRED
 * Instagram Highlights support is deferred pending a legitimate
 * production-capable upstream architecture/API.
 *
 * Current platform constraints:
 * - Upstream Instagram Stories & Highlights endpoints strictly enforce
 *   authenticated session boundaries.
 * - Anonymous, unauthenticated clients cannot fetch highlight reel collections
 *   directly without an upstream session-pooling proxy API.
 * - Spawning local Chrome/CDP instances is not suitable for remote cloud servers.
 *
 * When a legitimate commercial API or production architecture is integrated,
 * endpoints can be re-enabled here.
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * GET /api/highlights/:username
 * Status: Deferred / Under Maintenance
 */
router.get('/:username', anonLimiter, async (req, res) => {
  return res.status(503).json({
    success: false,
    error: 'Instagram Highlights support is currently unavailable due to upstream platform restrictions. Please use Instagram Reels or Video downloaders.',
    code: 503,
    deferred: true
  });
});

/**
 * GET /api/highlights/items/:highlightId
 * Status: Deferred / Under Maintenance
 */
router.get('/items/:highlightId', anonLimiter, async (req, res) => {
  return res.status(503).json({
    success: false,
    error: 'Instagram Highlights support is currently unavailable due to upstream platform restrictions. Please use Instagram Reels or Video downloaders.',
    code: 503,
    deferred: true
  });
});

/* ─────────────────────────────────────────────────────────────
   PRESERVED LEGACY LOGIC FOR FUTURE ARCHITECTURAL REDESIGN
   The functions below are preserved for when an authenticated
   upstream proxy service is integrated.
   ───────────────────────────────────────────────────────────── */

async function _legacyGetHighlights(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  try {
    const freeRes = await freeScraper.scrapeHighlights(cleanUsername);
    if (freeRes && freeRes.success && freeRes.highlights && freeRes.highlights.length > 0) {
      return { success: true, highlights: freeRes.highlights, count: freeRes.highlights.length };
    }
  } catch (err) {
    console.warn('[Highlights] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getHighlights(cleanUsername);
  if (!result.success) return result;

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
  return { success: true, highlights, count: highlights.length };
}

async function _legacyGetHighlightItems(highlightId) {
  try {
    const freeRes = await freeScraper.scrapeHighlightItems(highlightId);
    if (freeRes && freeRes.success && freeRes.stories && freeRes.stories.length > 0) {
      return { success: true, stories: freeRes.stories, count: freeRes.stories.length };
    }
  } catch (err) {
    console.warn('[Highlight Items] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getHighlightItems(highlightId);
  if (!result.success) return result;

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
  return { success: true, stories, count: stories.length };
}

module.exports = router;
