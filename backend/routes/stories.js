const express        = require('express');
const router         = express.Router();
const freeScraper    = require('../services/freeInstagramScraper');
const instagramAPI   = require('../services/instagramAPI');
const sessionManager = require('../utils/sessionManager');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/stories/:username
 * Returns active stories for a public or followed Instagram profile.
 *
 * Priority (handled in freeInstagramScraper.scrapeStories):
 *   1. yt-dlp with authenticated session
 *   2. CDP (if Chrome is running)
 *   3. LOGIN_REQUIRED response
 *
 * This route propagates clear error codes — never a silent empty array.
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = (username || '').replace(/^@/, '').trim();

  if (!cleanUsername) {
    return res.status(400).json({ success: false, error: 'Username is required' });
  }

  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: GET /stories/:username, username: @${cleanUsername}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // Method 1: Free scraper (yt-dlp with session → CDP fallback)
  try {
    const freeRes = await freeScraper.scrapeStories(cleanUsername);

    if (freeRes && freeRes.success && freeRes.stories && freeRes.stories.length > 0) {
      // Stories retrieved — pass through all fields
      return res.json({
        success:       true,
        stories:       freeRes.stories,
        count:         freeRes.stories.length,
        authenticated: sessionStatus.authenticated,
        requiresLogin: false,
        isPrivate:     !!freeRes.isPrivate,
        isRestricted:  !!freeRes.isRestricted,
        message:       freeRes.message || '',
      });
    }

    // LOGIN_REQUIRED from free scraper — no sessionid available at all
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

    // Private/restricted account
    if (freeRes && (freeRes.isPrivate || freeRes.isRestricted)) {
      return res.status(403).json({
        success:       false,
        stories:       [],
        count:         0,
        isPrivate:     !!freeRes.isPrivate,
        isRestricted:  !!freeRes.isRestricted,
        requiresLogin: !!freeRes.requiresLogin,
        code:          'ACCOUNT_RESTRICTED',
        message:       freeRes.message,
      });
    }

    // Session exists but no stories found — fall through to RapidAPI
    if (freeRes && freeRes.code === 'NO_STORIES') {
      console.log(`[Instagram] yt-dlp/CDP returned no stories for @${cleanUsername}; trying RapidAPI`);
    }
  } catch (err) {
    console.warn(`[Instagram] free scraper stories error, username: @${cleanUsername}, reason: ${err.message}`);
  }

  // Method 2: RapidAPI fallback (resolves user_id then fetches stories endpoint)
  try {
    const result = await instagramAPI.getStories(cleanUsername);

    if (!result.success) {
      const httpCode = result.code === 404 ? 404 : result.code === 401 ? 401 : 502;
      console.log(`[Instagram] stories failure reason: RapidAPI ${result.code}, username: @${cleanUsername}`);
      return res.status(httpCode).json({
        success:       false,
        stories:       [],
        count:         0,
        requiresLogin: result.code === 401,
        authenticated: sessionStatus.authenticated,
        code:          result.code === 404 ? 'NOT_FOUND' : 'API_ERROR',
        error:         result.error || 'Could not retrieve stories.',
      });
    }

    const items = Array.isArray(result.data) ? result.data
                : (result.data?.items || result.data?.reels || []);

    const stories = items.map((item) => ({
      id:          String(item.id || item.pk),
      type:        item.media_type === 2 ? 'video' : 'image',
      url:         item.video_versions?.[0]?.url
                    || item.image_versions2?.candidates?.[0]?.url
                    || item.display_url || '',
      thumbnailUrl: item.image_versions2?.candidates?.[0]?.url
                    || item.display_url || '',
      timestamp:   item.taken_at || item.device_timestamp,
      expiresAt:   item.expiring_at,
      duration:    item.video_duration || null,
      isVideo:     item.media_type === 2,
    }));

    console.log(`[Instagram] stories resolved \u2014 source: RapidAPI (${result._apiName}), count: ${stories.length}, username: @${cleanUsername}`);

    return res.json({
      success:       true,
      stories,
      count:         stories.length,
      authenticated: sessionStatus.authenticated,
      requiresLogin: false,
      isPrivate:     false,
      isRestricted:  false,
      message:       '',
    });

  } catch (err) {
    console.error(`[Instagram] stories unhandled error, username: @${cleanUsername}, reason: ${err.message}`);
    return res.status(500).json({
      success: false,
      stories: [],
      count:   0,
      error:   'Failed to retrieve stories. Please try again later.',
      code:    'SERVER_ERROR',
    });
  }
});

module.exports = router;
