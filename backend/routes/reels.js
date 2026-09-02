const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

// ─── Helper: Select highest quality video stream with audio ───────────────────
function extractBestVideoUrl(item) {
  if (!item) return null;

  // 1. Direct fields
  if (item.video_url && typeof item.video_url === 'string') return item.video_url;
  if (item.download_url && typeof item.download_url === 'string') return item.download_url;

  // 2. Video versions candidate list (prioritize high resolution with audio)
  if (Array.isArray(item.video_versions) && item.video_versions.length > 0) {
    // Sort by resolution
    const sorted = [...item.video_versions].sort((a, b) => {
      const resA = (a.width || 0) * (a.height || 0);
      const resB = (b.width || 0) * (b.height || 0);
      return resB - resA;
    });

    const validVersion = sorted.find(v => v.url && typeof v.url === 'string');
    if (validVersion) return validVersion.url;
  }

  // 3. Carousel media if video
  if (item.carousel_media && Array.isArray(item.carousel_media)) {
    const firstVid = item.carousel_media.find(m => m.video_versions?.[0]?.url);
    if (firstVid) return firstVid.video_versions[0].url;
  }

  // 4. Fallback
  return item.display_url || null;
}

// ─── Helper: normalise a media node from either API shape ─────────────────────
function normaliseMedia(item) {
  if (!item) return null;

  const videoUrl = extractBestVideoUrl(item);

  const thumbnailUrl =
    item.thumbnail_src ||
    item.display_url ||
    item.image_versions2?.candidates?.[0]?.url ||
    item.thumbnail_url ||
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

  if (raw?.data?.items && Array.isArray(raw.data.items)) {
    items = raw.data.items.map(i => i?.media || i).filter(Boolean);
  } else if (raw?.user_posts) {
    items = raw.user_posts
      .map(p => p?.node || p)
      .filter(n => n?.is_video || n?.video_url || n?.video_versions);
  } else {
    const d = raw?.data || raw || {};
    items = (d?.items || []).filter(i => i.media_type === 2 || i.is_video);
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

  let result = await instagramAPI.getMediaByUrl(url);

  if (!result.success || !result.data) {
    // Ultimate local extractor fallback using socialMediaService
    try {
      const socialService = require('../services/socialMediaService');
      const fallbackResult = await socialService.getSocialVideoInfo(url);
      if (fallbackResult.success && fallbackResult.video) {
        const v = fallbackResult.video;
        return res.json({
          success: true,
          reel: {
            id:             v.id || 'reel_' + Date.now(),
            code:           v.id || '',
            videoUrl:       v.videoUrl,
            thumbnailUrl:   v.thumbnail,
            caption:        v.title || v.description || '',
            likeCount:      v.likeCount || 0,
            commentCount:   v.commentCount || 0,
            viewCount:      0,
            duration:       v.duration || 0,
            username:       v.uploader || 'instagram_creator',
            userFullName:   v.uploader || 'Instagram User',
            userProfilePic: v.uploaderAvatar || null,
            isVideo:        true,
            carouselItems:  null,
          }
        });
      }
    } catch (_) {}

    return res.status(result.code || 500).json({ error: result.error || 'Failed to fetch reel' });
  }

  const raw = result.data;
  const item = raw?.data?.items?.[0] || raw?.items?.[0] || raw?.data || raw;

  const videoUrl = extractBestVideoUrl(item);
  const thumbnailUrl = item.thumbnail_src || item.display_url || item.image_versions2?.candidates?.[0]?.url;

  const reel = {
    id:              item.id || item.pk || item.shortcode,
    code:            item.shortcode || item.code,
    videoUrl,
    thumbnailUrl,
    caption:         item.caption?.text || item.accessibility_caption || item.description || '',
    likeCount:       item.like_count || item.edge_media_preview_like?.count || 0,
    commentCount:    item.comment_count || item.edge_media_to_comment?.count || 0,
    viewCount:       item.play_count || item.video_view_count || item.view_count || 0,
    duration:        item.video_duration || 0,
    timestamp:       item.taken_at || item.taken_at_timestamp,
    username:        item.user?.username || item.owner?.username,
    userFullName:    item.user?.full_name || item.owner?.full_name,
    userProfilePic:  item.user?.profile_pic_url,
    isVideo:         item.is_video ?? (item.media_type === 2 || !!videoUrl),
    carouselItems:   item.carousel_media?.map(m => ({
      type:         m.media_type === 2 ? 'video' : 'image',
      url:          extractBestVideoUrl(m) || m.image_versions2?.candidates?.[0]?.url,
      thumbnailUrl: m.image_versions2?.candidates?.[0]?.url,
    })) || null,
  };

  res.json({ success: true, reel });
});

module.exports = router;
