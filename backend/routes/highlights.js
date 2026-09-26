const express       = require('express');
const router        = express.Router();
const freeScraper   = require('../services/freeInstagramScraper');
const instagramAPI  = require('../services/instagramAPI');
const sessionManager = require('../utils/sessionManager');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * ═══════════════════════════════════════════════════════════════
 * routes/highlights.js — Instagram Highlights Route
 *
 * Highlights tray (list of collections):
 *   Primary:   CDP via freeInstagramScraper (if Chrome is running)
 *   Secondary: RapidAPI pool (instagramAPI.getHighlights)
 *   Fallback:  LOGIN_REQUIRED response
 *
 * Highlight items (media inside a collection):
 *   Primary:   yt-dlp with authenticated session (sessionManager)
 *   Secondary: CDP (if Chrome is running)
 *   Fallback:  LOGIN_REQUIRED response
 *
 * Session source is never hardcoded — see sessionManager.js.
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * GET /api/highlights/:username
 * Returns highlights tray for a public profile.
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = (username || '').replace(/^@/, '').trim();

  if (!cleanUsername) {
    return res.status(400).json({ success: false, error: 'Username is required' });
  }

  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: GET /highlights/:username, username: @${cleanUsername}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // Method 1: Free scraper (CDP if Chrome is running)
  try {
    const freeRes = await freeScraper.scrapeHighlights(cleanUsername);

    // CDP succeeded with real data
    if (freeRes && freeRes.success && freeRes.highlights && freeRes.highlights.length > 0) {
      console.log(`[Instagram] highlights-tray resolved \u2014 source: free-scraper/CDP, count: ${freeRes.highlights.length}`);
      return res.json({
        success: true,
        highlights: freeRes.highlights,
        count: freeRes.highlights.length,
        authenticated: sessionStatus.authenticated,
      });
    }

    // Hard privacy/restriction signal — return it directly
    if (freeRes && (freeRes.isPrivate || freeRes.isRestricted)) {
      return res.status(403).json({
        success: false,
        error: freeRes.message,
        isPrivate:    !!freeRes.isPrivate,
        isRestricted: !!freeRes.isRestricted,
        code: 'ACCOUNT_RESTRICTED',
      });
    }

    // code === 'FALLTHROUGH': free scraper couldn't get data; try RapidAPI below
  } catch (err) {
    console.warn(`[Instagram] free scraper highlights error, username: @${cleanUsername}, reason: ${err.message}`);
  }

  // Method 2: RapidAPI pool (does not require our own session for public profiles)
  try {
    const result = await instagramAPI.getHighlights(cleanUsername);

    if (!result.success) {
      const httpCode = result.code === 404 ? 404 : 502;
      console.log(`[Instagram] highlights-tray failure reason: RapidAPI ${result.code}, username: @${cleanUsername}`);
      return res.status(httpCode).json({
        success: false,
        error: result.error || 'Could not retrieve highlights. Account may be private.',
        code: result.code === 404 ? 'NOT_FOUND' : 'API_ERROR',
        authenticated: sessionStatus.authenticated,
      });
    }

    const raw = result.data;
    const items = raw?.tray || raw?.items || (Array.isArray(raw) ? raw : []);

    const highlights = items.map((item) => ({
      id:        (item.id || item.pk || '').toString().replace('highlight:', ''),
      title:     item.title || '',
      coverUrl:  item.cover_media?.cropped_image_version?.url
                  || item.cover_media_cropped_thumbnail?.url
                  || item.cover_image_version2?.url
                  || '',
      itemCount: item.media_count || 0,
    }));

    console.log(`[Instagram] highlights-tray resolved \u2014 source: RapidAPI (${result._apiName}), count: ${highlights.length}`);

    return res.json({
      success:       true,
      highlights,
      count:         highlights.length,
      authenticated: sessionStatus.authenticated,
    });

  } catch (err) {
    console.error(`[Instagram] highlights-tray unhandled error, username: @${cleanUsername}, reason: ${err.message}`);
    return res.status(500).json({
      success: false,
      error:   'Failed to retrieve highlights. Please try again later.',
      code:    'SERVER_ERROR',
    });
  }
});

/**
 * GET /api/highlights/items/:highlightId
 * Returns media items inside a specific highlight collection.
 */
router.get('/items/:highlightId', anonLimiter, async (req, res) => {
  const { highlightId } = req.params;

  if (!highlightId) {
    return res.status(400).json({ success: false, error: 'Highlight ID is required' });
  }

  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: GET /highlights/items/:id, highlight_id: ${highlightId}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // Method 1: Free scraper (yt-dlp with session → CDP fallback)
  try {
    const freeRes = await freeScraper.scrapeHighlightItems(highlightId);

    if (freeRes && freeRes.success && freeRes.stories && freeRes.stories.length > 0) {
      console.log(`[Instagram] highlight-items resolved \u2014 source: free-scraper, count: ${freeRes.stories.length}, highlight_id: ${highlightId}`);
      return res.json({
        success:       true,
        stories:       freeRes.stories,
        count:         freeRes.stories.length,
        authenticated: sessionStatus.authenticated,
      });
    }

    // LOGIN_REQUIRED from free scraper
    if (freeRes && freeRes.code === 'LOGIN_REQUIRED') {
      return res.status(401).json({
        success:       false,
        stories:       [],
        count:         0,
        requiresLogin: true,
        authenticated: false,
        code:          'LOGIN_REQUIRED',
        message:       freeRes.message,
      });
    }
  } catch (err) {
    console.warn(`[Instagram] free scraper highlight items error, highlight_id: ${highlightId}, reason: ${err.message}`);
  }

  // Method 2: RapidAPI (FastReliable highlight_stories endpoint)
  try {
    const result = await instagramAPI.getHighlightItems(highlightId);

    if (!result.success) {
      console.log(`[Instagram] highlight-items failure reason: RapidAPI ${result.code}, highlight_id: ${highlightId}`);
      return res.status(result.code === 404 ? 404 : 502).json({
        success: false,
        error:   result.error || 'Could not retrieve highlight items.',
        code:    result.code === 404 ? 'NOT_FOUND' : 'API_ERROR',
      });
    }

    const raw   = result.data;
    const items = raw?.items || (Array.isArray(raw) ? raw : []);

    const stories = items.map((item) => ({
      id:          String(item.id || item.pk),
      type:        item.media_type === 2 ? 'video' : 'image',
      url:         item.video_versions?.[0]?.url
                    || item.image_versions2?.candidates?.[0]?.url
                    || '',
      thumbnailUrl: item.image_versions2?.candidates?.[0]?.url || '',
      timestamp:   item.taken_at,
      duration:    item.video_duration || null,
      isVideo:     item.media_type === 2,
    }));

    console.log(`[Instagram] highlight-items resolved \u2014 source: RapidAPI (${result._apiName}), count: ${stories.length}, highlight_id: ${highlightId}`);

    return res.json({
      success:       true,
      stories,
      count:         stories.length,
      authenticated: sessionStatus.authenticated,
    });

  } catch (err) {
    console.error(`[Instagram] highlight-items unhandled error, highlight_id: ${highlightId}, reason: ${err.message}`);
    return res.status(500).json({
      success: false,
      error:   'Failed to retrieve highlight items. Please try again later.',
      code:    'SERVER_ERROR',
    });
  }
});

module.exports = router;
