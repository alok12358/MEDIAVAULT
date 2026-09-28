const express        = require('express');
const router         = express.Router();
const freeScraper    = require('../services/freeInstagramScraper');
const instagramAPI   = require('../services/instagramAPI');
const sessionManager = require('../utils/sessionManager');
const brightData     = require('../services/brightDataInstagram');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * ═══════════════════════════════════════════════════════════════
 * routes/highlights.js — Instagram Highlights Route
 *
 * Highlights tray (list of collections):
 *   Tier 1: Bright Data Profile Scraper (public profile highlights)
 *   Tier 2: Headless Chrome CDP (if running)
 *   Tier 3: RapidAPI pool (instagramAPI.getHighlights)
 *   Tier 4: Clean structured error
 *
 * Highlight items (media inside a collection):
 *   Tier 1: Bright Data Scraper (stories/highlights/ID URL)
 *   Tier 2: Local yt-dlp with authenticated session (sessionManager)
 *   Tier 3: Chrome CDP fallback (if running)
 *   Tier 4: RapidAPI (highlight_stories endpoint)
 *   Tier 5: Clean structured error (never a fake success)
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
  console.log(`[Instagram Highlights] Tray requested for @${cleanUsername}`);

  // ─── TIER 1: Bright Data Profile Scraper ─────────────────────────────────────
  try {
    const bdProfile = await brightData.fetchInstagramProfile(cleanUsername);
    if (bdProfile.success && Array.isArray(bdProfile.profile?.highlights) && bdProfile.profile.highlights.length > 0) {
      const highlights = bdProfile.profile.highlights.map((h, i) => ({
        id:        String(h.id || h.pk || `hl_${i}`).replace(/^highlight:/, ''),
        title:     h.title || `Highlight ${i + 1}`,
        coverUrl:  h.cover_url || h.cover_media?.cropped_image_version?.url || h.thumbnail || '',
        itemCount: h.media_count || h.itemCount || 0,
      }));

      console.log(`[Instagram Highlights] ✅ Resolved tray via Bright Data: count = ${highlights.length}`);
      return res.json({
        success:       true,
        highlights,
        count:         highlights.length,
        provider:      'brightdata',
        authenticated: false,
      });
    }

    if (bdProfile.code === 'PROFILE_NOT_FOUND') {
      return res.status(404).json({
        success: false,
        error:   `Account @${cleanUsername} was not found on Instagram.`,
        code:    'NOT_FOUND',
      });
    }

    if (bdProfile.profile?.isPrivate) {
      return res.status(403).json({
        success:   false,
        error:     `Account @${cleanUsername} is private. Highlights cannot be accessed.`,
        isPrivate: true,
        code:      'ACCOUNT_RESTRICTED',
      });
    }
  } catch (err) {
    console.warn(`[Instagram Highlights] Bright Data tray error: ${err.message}`);
  }

  // ─── TIER 2: Free Scraper / Chrome CDP ───────────────────────────────────────
  try {
    const freeRes = await freeScraper.scrapeHighlights(cleanUsername);

    if (freeRes && freeRes.success && freeRes.highlights && freeRes.highlights.length > 0) {
      console.log(`[Instagram Highlights] ✅ Resolved tray via CDP: count = ${freeRes.highlights.length}`);
      return res.json({
        success:       true,
        highlights:    freeRes.highlights,
        count:         freeRes.highlights.length,
        provider:      'cdp',
        authenticated: sessionStatus.authenticated,
      });
    }

    if (freeRes && (freeRes.isPrivate || freeRes.isRestricted)) {
      return res.status(403).json({
        success:      false,
        error:        freeRes.message,
        isPrivate:    !!freeRes.isPrivate,
        isRestricted: !!freeRes.isRestricted,
        code:         'ACCOUNT_RESTRICTED',
      });
    }
  } catch (err) {
    console.warn(`[Instagram Highlights] Free scraper tray error: ${err.message}`);
  }

  // ─── TIER 3: RapidAPI Pool Fallback ─────────────────────────────────────────
  try {
    const result = await instagramAPI.getHighlights(cleanUsername);

    if (result.success && result.data) {
      const raw = result.data;
      const items = raw?.tray || raw?.items || (Array.isArray(raw) ? raw : []);

      if (items.length > 0) {
        const highlights = items.map((item) => ({
          id:        (item.id || item.pk || '').toString().replace(/^highlight:/, ''),
          title:     item.title || '',
          coverUrl:  item.cover_media?.cropped_image_version?.url
                      || item.cover_media_cropped_thumbnail?.url
                      || item.cover_image_version2?.url
                      || '',
          itemCount: item.media_count || 0,
        }));

        console.log(`[Instagram Highlights] ✅ Resolved tray via RapidAPI: count = ${highlights.length}`);
        return res.json({
          success:       true,
          highlights,
          count:         highlights.length,
          provider:      'rapidapi',
          authenticated: sessionStatus.authenticated,
        });
      }
    }
  } catch (err) {
    console.warn(`[Instagram Highlights] RapidAPI tray fallback error: ${err.message}`);
  }

  // ─── TIER 4: Final Structured Error ─────────────────────────────────────────
  return res.status(404).json({
    success:       false,
    error:         `Could not retrieve highlights for @${cleanUsername}. The account may have no public highlights or is private.`,
    code:          'NOT_FOUND',
    authenticated: sessionStatus.authenticated,
  });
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

  const cleanHighlightId = highlightId.toString().replace(/^highlight:/, '').trim();
  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram Highlights] Items requested for highlight ID: ${cleanHighlightId}`);

  // ─── TIER 1: Bright Data Scraper via Highlight URL ─────────────────────────
  try {
    const hlUrl = `https://www.instagram.com/stories/highlights/${cleanHighlightId}/`;
    const bdResult = await brightData.fetchInstagramPost(hlUrl);

    if (bdResult.success && bdResult.post) {
      const p = bdResult.post;
      let stories = [];

      if (p.carouselItems && p.carouselItems.length > 0) {
        stories = p.carouselItems.map((item, idx) => ({
          id:           `hl_${cleanHighlightId}_${idx + 1}`,
          type:         item.type || 'image',
          url:          item.downloadUrl || item.videoUrl || item.imageUrl,
          mediaUrl:     item.downloadUrl || item.videoUrl || item.imageUrl,
          thumbnailUrl: item.imageUrl || item.downloadUrl,
          timestamp:    p.timestamp || Math.floor(Date.now() / 1000),
          duration:     null,
          isVideo:      item.type === 'video',
        }));
      } else if (p.downloadUrl || p.videoUrl || p.imageUrl) {
        stories = [{
          id:           `hl_${cleanHighlightId}_1`,
          type:         p.type || (p.videoUrl ? 'video' : 'image'),
          url:          p.downloadUrl || p.videoUrl || p.imageUrl,
          mediaUrl:     p.downloadUrl || p.videoUrl || p.imageUrl,
          thumbnailUrl: p.imageUrl || p.downloadUrl,
          timestamp:    p.timestamp || Math.floor(Date.now() / 1000),
          duration:     null,
          isVideo:      p.type === 'video' || !!p.videoUrl,
        }];
      }

      if (stories.length > 0) {
        console.log(`[Instagram Highlights] ✅ Resolved items via Bright Data: count = ${stories.length}`);
        return res.json({
          success:       true,
          stories,
          count:         stories.length,
          provider:      'brightdata',
          authenticated: false,
        });
      }
    }
  } catch (err) {
    console.warn(`[Instagram Highlights] Bright Data items error: ${err.message}`);
  }

  // ─── TIER 2: Local yt-dlp with Authenticated Session ────────────────────────
  if (sessionStatus.authenticated) {
    try {
      const freeRes = await freeScraper.scrapeHighlightItems(cleanHighlightId);

      if (freeRes && freeRes.success && freeRes.stories && freeRes.stories.length > 0) {
        console.log(`[Instagram Highlights] ✅ Resolved items via yt-dlp session: count = ${freeRes.stories.length}`);
        return res.json({
          success:       true,
          stories:       freeRes.stories,
          count:         freeRes.stories.length,
          provider:      'session_ytdlp',
          authenticated: true,
        });
      }
    } catch (err) {
      console.warn(`[Instagram Highlights] yt-dlp items error: ${err.message}`);
    }
  }

  // ─── TIER 3: RapidAPI Fallback ──────────────────────────────────────────────
  try {
    const result = await instagramAPI.getHighlightItems(cleanHighlightId);

    if (result.success && result.data) {
      const raw   = result.data;
      const items = raw?.items || (Array.isArray(raw) ? raw : []);

      if (items.length > 0) {
        const stories = items.map((item) => ({
          id:          String(item.id || item.pk),
          type:        item.media_type === 2 ? 'video' : 'image',
          url:         item.video_versions?.[0]?.url
                        || item.image_versions2?.candidates?.[0]?.url
                        || '',
          mediaUrl:    item.video_versions?.[0]?.url
                        || item.image_versions2?.candidates?.[0]?.url
                        || '',
          thumbnailUrl: item.image_versions2?.candidates?.[0]?.url || '',
          timestamp:   item.taken_at,
          duration:    item.video_duration || null,
          isVideo:     item.media_type === 2,
        }));

        console.log(`[Instagram Highlights] ✅ Resolved items via RapidAPI: count = ${stories.length}`);
        return res.json({
          success:       true,
          stories,
          count:         stories.length,
          provider:      'rapidapi',
          authenticated: sessionStatus.authenticated,
        });
      }
    }
  } catch (err) {
    console.warn(`[Instagram Highlights] RapidAPI items fallback error: ${err.message}`);
  }

  // ─── TIER 4: Final Truthful Structured Response ─────────────────────────────
  return res.status(sessionStatus.authenticated ? 404 : 401).json({
    success:       false,
    stories:       [],
    count:         0,
    requiresLogin: !sessionStatus.authenticated,
    authenticated: sessionStatus.authenticated,
    code:          sessionStatus.authenticated ? 'NO_ITEMS' : 'LOGIN_REQUIRED',
    error:         sessionStatus.authenticated
      ? 'No media items found for this highlight collection.'
      : 'Viewing highlight story items requires an active Bright Data integration or an authenticated Instagram session.',
  });
});

module.exports = router;
