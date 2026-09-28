const express        = require('express');
const router         = express.Router();
const freeScraper    = require('../services/freeInstagramScraper');
const instagramAPI   = require('../services/instagramAPI');
const sessionManager = require('../utils/sessionManager');
const brightData     = require('../services/brightDataInstagram');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/stories/:username
 * Returns active 24-hour stories for an Instagram profile.
 *
 * Provider Priority Chain:
 *   1. Bright Data Story Scraper API (Primary for public stories)
 *   2. Local yt-dlp with authenticated session (sessionManager)
 *   3. Headless Chrome CDP evaluation (if Chrome is active)
 *   4. RapidAPI pool fallback
 *   5. Clean structured error (never a silent empty array)
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = (username || '').replace(/^@/, '').trim();

  if (!cleanUsername) {
    return res.status(400).json({ success: false, error: 'Username is required' });
  }

  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram Stories] Querying @${cleanUsername} (Session authenticated: ${sessionStatus.authenticated})`);

  // ─── TIER 1: Bright Data Story Scraper API (Primary) ─────────────────────────
  try {
    const bdResult = await brightData.fetchInstagramStories(cleanUsername);

    if (bdResult.success) {
      if (bdResult.stories && bdResult.stories.length > 0) {
        console.log(`[Instagram Stories] ✅ Resolved via Bright Data: count = ${bdResult.stories.length}`);
        const stories = bdResult.stories.map(s => ({
          ...s,
          url: s.mediaUrl || s.url, // ensure dual compatibility with frontend
        }));
        return res.json({
          success:       true,
          stories,
          count:         stories.length,
          provider:      'brightdata',
          authenticated: false,
          requiresLogin: false,
          isPrivate:     false,
          message:       '',
        });
      }

      if (bdResult.code === 'NO_STORIES') {
        console.log(`[Instagram Stories] Bright Data reported no active stories for @${cleanUsername}`);
        return res.json({
          success: true,
          stories: [],
          count: 0,
          code: 'NO_STORIES',
          message: `No active public stories found for @${cleanUsername}. Stories expire after 24 hours.`,
        });
      }
    }

    if (bdResult.code === 'PROFILE_NOT_FOUND' || bdResult.code === 'NOT_FOUND') {
      return res.status(404).json({
        success: false,
        stories: [],
        count: 0,
        code: 'PROFILE_NOT_FOUND',
        error: `Account @${cleanUsername} was not found on Instagram.`,
      });
    }

    if (bdResult.code === 'PRIVATE_ACCOUNT') {
      return res.status(403).json({
        success: false,
        stories: [],
        count: 0,
        isPrivate: true,
        code: 'PRIVATE_ACCOUNT',
        error: `Account @${cleanUsername} is private. Private stories cannot be accessed.`,
      });
    }

    console.log(`[Instagram Stories] Bright Data passed through: ${bdResult.code || bdResult.error || 'unsupported'}`);
  } catch (err) {
    console.warn(`[Instagram Stories] Bright Data error: ${err.message}`);
  }

  // ─── TIER 2: Local yt-dlp Engine with Authenticated Session ─────────────────
  if (sessionStatus.authenticated) {
    try {
      console.log(`[Instagram Stories] Attempting yt-dlp with session for @${cleanUsername}`);
      const freeRes = await freeScraper.scrapeStories(cleanUsername);

      if (freeRes && freeRes.success && freeRes.stories && freeRes.stories.length > 0) {
        console.log(`[Instagram Stories] ✅ Resolved via yt-dlp session: count = ${freeRes.stories.length}`);
        return res.json({
          success:       true,
          stories:       freeRes.stories,
          count:         freeRes.stories.length,
          provider:      'session_ytdlp',
          authenticated: true,
          requiresLogin: false,
          isPrivate:     !!freeRes.isPrivate,
          message:       freeRes.message || '',
        });
      }

      if (freeRes && freeRes.code === 'NO_STORIES') {
        return res.json({
          success: true,
          stories: [],
          count: 0,
          code: 'NO_STORIES',
          message: `No active stories found for @${cleanUsername}.`,
        });
      }
    } catch (err) {
      console.warn(`[Instagram Stories] yt-dlp session attempt error: ${err.message}`);
    }
  }

  // ─── TIER 3: RapidAPI Pool Fallback ─────────────────────────────────────────
  try {
    const result = await instagramAPI.getStories(cleanUsername);

    if (result.success && result.data) {
      const items = Array.isArray(result.data) ? result.data
                  : (result.data?.items || result.data?.reels || []);

      if (items.length > 0) {
        const stories = items.map((item) => ({
          id:           String(item.id || item.pk),
          type:         item.media_type === 2 ? 'video' : 'image',
          url:          item.video_versions?.[0]?.url
                        || item.image_versions2?.candidates?.[0]?.url
                        || item.display_url || '',
          mediaUrl:     item.video_versions?.[0]?.url
                        || item.image_versions2?.candidates?.[0]?.url
                        || item.display_url || '',
          thumbnailUrl: item.image_versions2?.candidates?.[0]?.url
                        || item.display_url || '',
          timestamp:    item.taken_at || item.device_timestamp,
          expiresAt:    item.expiring_at,
          duration:     item.video_duration || null,
          isVideo:      item.media_type === 2,
        }));

        console.log(`[Instagram Stories] ✅ Resolved via RapidAPI (${result._apiName}): count = ${stories.length}`);
        return res.json({
          success:       true,
          stories,
          count:         stories.length,
          provider:      'rapidapi',
          authenticated: sessionStatus.authenticated,
          requiresLogin: false,
          isPrivate:     false,
          message:       '',
        });
      }
    }
  } catch (err) {
    console.warn(`[Instagram Stories] RapidAPI fallback error: ${err.message}`);
  }

  // ─── TIER 4: Final Structured Error ─────────────────────────────────────────
  return res.status(401).json({
    success:       false,
    stories:       [],
    count:         0,
    requiresLogin: true,
    authenticated: sessionStatus.authenticated,
    code:          'LOGIN_REQUIRED',
    message:       'Instagram stories require an authenticated session or an active Bright Data Story scraper integration.',
  });
});

module.exports = router;
