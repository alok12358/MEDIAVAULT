const express = require('express');
const router = express.Router();
const axios = require('axios');
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware, invalidateCache } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

const freeScraper = require('../services/freeInstagramScraper');

/**
 * GET /api/profile/proxy/image?url=...
 * Proxies Instagram CDN profile pictures & media to bypass browser CORS / Referrer restrictions
 */
router.get('/proxy/image', async (req, res) => {
  const { url } = req.query;
  if (!url) {
    return res.status(400).send('Image URL is required');
  }

  try {
    const response = await axios({
      method: 'GET',
      url: decodeURIComponent(url),
      responseType: 'stream',
      timeout: 12000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    });

    res.setHeader('Content-Type', response.headers['content-type'] || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    response.data.pipe(res);
  } catch (err) {
    res.status(502).send('Error proxying image');
  }
});

/**
 * GET /api/profile/:username
 * Returns public profile information & HD DP
 */
router.get('/:username', anonLimiter, async (req, res, next) => {
  const { username } = req.params;

  if (!username || username.length < 1 || username.length > 30) {
    return res.status(400).json({ error: 'Invalid username' });
  }

  // Sanitize username — remove @ if present
  const cleanUsername = username.replace(/^@/, '').trim();

  // If user requested fresh data, invalidate cache
  if (req.query.refresh) {
    invalidateCache('profile', cleanUsername);
  }

  // Try 100% Free Scraper first (live Chrome CDP & public web)
  try {
    const freeRes = await freeScraper.scrapeProfile(cleanUsername);
    if (freeRes.success && freeRes.profile) {
      return res.json({ success: true, profile: freeRes.profile });
    }
  } catch (err) {
    console.warn('[Profile] Free scraper failed:', err.message);
  }

  // Fallback to instagramAPI if available
  const result = await instagramAPI.getProfile(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error || 'Failed to fetch profile' });
  }

  const raw =
    result.data?.user_data ??
    result.data?.User ??
    result.data?.user ??
    result.data?.data ??
    result.data ??
    {};

  const profile = {
    id:             raw?.id || raw?.pk,
    username:       raw?.username,
    fullName:       raw?.full_name,
    bio:            raw?.biography || raw?.bio,
    website:        raw?.external_url || raw?.website,
    profilePicUrl:  raw?.hd_profile_pic_url_info?.url || raw?.profile_pic_url,
    isVerified:     raw?.is_verified ?? false,
    isPrivate:      raw?.is_private ?? false,
    followersCount: raw?.follower_count  ?? raw?.edge_followed_by?.count ?? 0,
    followingCount: raw?.following_count ?? raw?.edge_follow?.count      ?? 0,
    postsCount:     raw?.media_count     ?? raw?.edge_owner_to_timeline_media?.count ?? 0,
    category:       raw?.category_name   ?? null,
    isBusiness:     raw?.is_business_account ?? false,
  };

  res.json({ success: true, profile });
});

module.exports = router;
