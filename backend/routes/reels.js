const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

// ─── Helper: normalise a media node from either API shape ─────────────────────
function normaliseMedia(item) {
  if (!item) return null;

  // New stable API uses different field names
  const videoUrl =
    item.video_url ||                             // get_media_data.php
    item.video_versions?.[0]?.url ||             // old shape
    item.display_url ||
    null;

  const thumbnailUrl =
    item.thumbnail_src ||                         // get_media_data_v2.php
    item.display_url ||
    item.image_versions2?.candidates?.[0]?.url ||
    null;

  return {
    id:            item.id || item.pk || item.shortcode,
    code:          item.shortcode || item.code,
    url:           item.shortcode
                     ? `https://www.instagram.com/reel/${item.shortcode}/`
                     : item.link || '',
    videoUrl,
    thumbnailUrl,
    caption:       item.caption?.text || item.accessibility_caption || item.description || '',
    likeCount:     item.like_count || item.edge_media_preview_like?.count || 0,
    commentCount:  item.comment_count || item.edge_media_to_comment?.count || 0,
    viewCount:     item.play_count || item.video_view_count || item.view_count || 0,
    duration:      item.video_duration || 0,
    timestamp:     item.taken_at || item.taken_at_timestamp,
    width:         item.original_width  || item.dimensions?.width,
    height:        item.original_height || item.dimensions?.height,
    isVideo:       !!(item.is_video || videoUrl),
  };
}

/**
 * GET /api/reels/:username
 * Returns video posts (reels) for a public profile.
 * The stable API returns posts in user_posts — we filter for videos only.
 */
router.get('/:username', anonLimiter, cacheMiddleware('reels'), async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  const result = await instagramAPI.getReels(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data;
  let items = [];

  // Secondary API shape: { data: { items: [ { media: {...} }, ... ] } }
  if (raw?.data?.items && Array.isArray(raw.data.items)) {
    items = raw.data.items.map(i => i?.media || i).filter(Boolean);
  } else if (raw?.user_posts) {
    // Old primary API shape
    items = raw.user_posts
      .map(p => p?.node || p)
      .filter(n => n?.is_video || n?.video_url);
  } else {
    // Generic fallback
    const d = raw?.data || raw || {};
    items = (d?.items || []).filter(i => i.media_type === 2);
  }

  const reels = items.map(normaliseMedia).filter(Boolean);

  res.json({ success: true, reels, count: reels.length });
});


/**
 * GET /api/reels/single/info?url=…
 * Returns single reel/post data by public Instagram URL
 */
router.get('/single/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Reel URL is required' });
  }

  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please provide a valid Instagram URL' });
  }

  const result = await instagramAPI.getMediaByUrl(url);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  // get_media_data.php returns flat object with video_url, display_url etc.
  const raw = result.data;
  const item = raw?.data?.items?.[0] || raw?.items?.[0] || raw;

  const reel = {
    id:              item.id || item.pk || item.shortcode,
    code:            item.shortcode || item.code,
    videoUrl:        item.video_url || item.video_versions?.[0]?.url,
    thumbnailUrl:    item.thumbnail_src || item.display_url || item.image_versions2?.candidates?.[0]?.url,
    caption:         item.caption?.text || item.accessibility_caption || item.description || '',
    likeCount:       item.like_count || item.edge_media_preview_like?.count || 0,
    commentCount:    item.comment_count || item.edge_media_to_comment?.count || 0,
    viewCount:       item.play_count || item.video_view_count || item.view_count || 0,
    duration:        item.video_duration || 0,
    timestamp:       item.taken_at || item.taken_at_timestamp,
    username:        item.user?.username || item.owner?.username,
    userFullName:    item.user?.full_name || item.owner?.full_name,
    userProfilePic:  item.user?.profile_pic_url,
    isVideo:         item.is_video ?? (item.media_type === 2),
    carouselItems:   item.carousel_media?.map(m => ({
      type:         m.media_type === 2 ? 'video' : 'image',
      url:          m.video_versions?.[0]?.url || m.image_versions2?.candidates?.[0]?.url,
      thumbnailUrl: m.image_versions2?.candidates?.[0]?.url,
    })) || null,
  };

  res.json({ success: true, reel });
});

module.exports = router;
