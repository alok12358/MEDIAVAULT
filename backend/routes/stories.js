const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/stories/:username
 * Returns stories only via a provider authorized to expose public stories.
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  if (!/^[A-Za-z0-9._]{1,30}$/.test(cleanUsername)) return res.status(400).json({error:'Invalid Instagram username'});
  if (process.env.INSTAGRAM_PUBLIC_STORIES_ENABLED !== 'true') {
    return res.json({success:true,stories:[],count:0,requiresLogin:true,message:'Public story access is unavailable through MediaVault. Open Instagram to view stories you are authorized to see.'});
  }
  const profile = await instagramAPI.getProfile(cleanUsername);
  const raw = profile?.data?.user_data;
  if (!profile?.success || !raw || raw.is_private !== false || String(raw.username || '').toLowerCase() !== cleanUsername.toLowerCase()) {
    return res.json({success:true,stories:[],count:0,isPrivate:raw?.is_private===true,requiresLogin:raw?.is_private!==true,message:'Public story access could not be verified.'});
  }

  const result = await instagramAPI.getStories(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const items = Array.isArray(result.data) ? result.data
              : (result.data?.items || result.data?.reels || []);

  const stories = (Array.isArray(items) ? items : []).filter(item => item && (item.id || item.pk) && (item.image_versions2?.candidates?.[0]?.url || item.video_versions?.[0]?.url || item.display_url)).map((item) => ({
    id:           String(item.id || item.pk),
    type:         item.media_type === 2 ? 'video' : 'image',
    url:          item.video_versions?.[0]?.url
                  || item.image_versions2?.candidates?.[0]?.url
                  || item.display_url || '',
    thumbnailUrl: item.image_versions2?.candidates?.[0]?.url
                  || item.display_url || '',
    timestamp:    item.taken_at || item.device_timestamp,
    expiresAt:    item.expiring_at,
    duration:     item.video_duration || null,
    isVideo:      item.media_type === 2,
  }));

  res.json({ success: true, stories, count: stories.length });
});

module.exports = router;
