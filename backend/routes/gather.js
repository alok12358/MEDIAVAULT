const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');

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

  if (!cleanUsername || cleanUsername.length < 1 || cleanUsername.length > 30) {
    return res.status(400).json({ error: 'Please enter a valid Instagram username.' });
  }

  const result = await instagramAPI.getFollowers(cleanUsername, cursor);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  // Secondary API returns { users: [...], next_max_id: '...', status: 'ok' }
  const raw        = result.data;
  const items      = raw?.users || raw?.items || (Array.isArray(raw) ? raw : []);
  const nextCursor = raw?.next_max_id || raw?.next_cursor || null;

  const followers = items.map(normalizeUser).filter(u => u.username);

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

  if (!cleanUsername || cleanUsername.length < 1 || cleanUsername.length > 30) {
    return res.status(400).json({ error: 'Please enter a valid Instagram username.' });
  }

  const result = await instagramAPI.getFollowing(cleanUsername, cursor);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw        = result.data;
  const items      = raw?.users || raw?.items || (Array.isArray(raw) ? raw : []);
  const nextCursor = raw?.next_max_id || raw?.next_cursor || null;

  const following = items.map(normalizeUser).filter(u => u.username);

  res.json({
    success: true,
    following,
    count:      following.length,
    nextCursor,
    hasMore:    !!nextCursor,
  });
});

module.exports = router;
