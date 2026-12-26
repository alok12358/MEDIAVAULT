const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');
const validUsername = value => typeof value === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(value);

async function verifyPublicProfile(username, res) {
  // Enable only when the configured provider is authorized to expose public connections.
  if (!require('../utils/publicInstagram').enabled('LISTS')) {
    res.status(503).json({ error: 'Follower lists are unavailable through MediaVault. View the public profile on Instagram.' });
    return false;
  }
  const profile = await instagramAPI.getProfile(username);
  const raw = profile?.data?.user_data;
  if (!profile?.success || !raw || raw.is_restricted || raw.is_private !== false || String(raw.username || '').toLowerCase() !== username.toLowerCase()) {
    res.status(raw?.is_private === true ? 403 : 503).json({ error: raw?.is_private === true ? 'This profile is private.' : 'Public profile access could not be verified.' });
    return false;
  }
  return true;
}

function normalizeUser(raw) {
  return {
    id:            String(raw?.pk || raw?.id || ''),
    username:      raw?.username || null,
    fullName:      raw?.full_name || null,
    profilePicUrl: raw?.profile_pic_url || null,
    isVerified:    raw?.is_verified || false,
    isPrivate:     raw?.is_private || false,
  };
}

// ─── GET /api/gather/followers/:username ──────────────────────────────────────
router.get('/followers/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cursor = req.query.cursor || null;
  const cleanUsername = username.replace(/^@/, '').trim();

  if (!validUsername(cleanUsername) || (cursor !== null && (typeof cursor !== 'string' || cursor.length > 512))) {
    return res.status(400).json({ error: 'Please enter a valid Instagram username.' });
  }

  if (!await verifyPublicProfile(cleanUsername, res)) return;
  const result = await instagramAPI.getFollowers(cleanUsername, cursor);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  // Secondary API returns { users: [...], next_max_id: '...', status: 'ok' }
  const raw        = result.data?.data ?? result.data;
  const items      = raw?.users || raw?.items || (Array.isArray(raw) ? raw : []);
  const nextCursor = raw?.next_max_id || raw?.next_cursor || raw?.pagination?.next_cursor || null;

  const followers = (Array.isArray(items) ? items : []).map(normalizeUser).filter(u => validUsername(u.username));

  res.json({
    success: true,
    followers,
    count:      followers.length,
    nextCursor,
    hasMore:    !!nextCursor,
  });
});

// ─── GET /api/gather/following/:username ──────────────────────────────────────
router.get('/following/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cursor = req.query.cursor || null;
  const cleanUsername = username.replace(/^@/, '').trim();

  if (!validUsername(cleanUsername) || (cursor !== null && (typeof cursor !== 'string' || cursor.length > 512))) {
    return res.status(400).json({ error: 'Please enter a valid Instagram username.' });
  }

  if (!await verifyPublicProfile(cleanUsername, res)) return;
  const result = await instagramAPI.getFollowing(cleanUsername, cursor);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw        = result.data?.data ?? result.data;
  const items      = raw?.users || raw?.items || (Array.isArray(raw) ? raw : []);
  const nextCursor = raw?.next_max_id || raw?.next_cursor || raw?.pagination?.next_cursor || null;

  const following = (Array.isArray(items) ? items : []).map(normalizeUser).filter(u => validUsername(u.username));

  res.json({
    success: true,
    following,
    count:      following.length,
    nextCursor,
    hasMore:    !!nextCursor,
  });
});

module.exports = router;

