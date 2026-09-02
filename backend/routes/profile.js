const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/profile/:username
 * Returns public profile information
 */
router.get('/:username', anonLimiter, cacheMiddleware('profile'), async (req, res) => {
  const { username } = req.params;

  if (!username || username.length < 1 || username.length > 30) {
    return res.status(400).json({ error: 'Invalid username' });
  }

  // Sanitize username — remove @ if present
  const cleanUsername = username.replace(/^@/, '').trim();

  const result = await instagramAPI.getProfile(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  // Primary API returns { user_data: {...}, user_posts: [...] }
  // Secondary API (fallback) returns { User: {...} } or { user: {...} }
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
