const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const socialService = require('../services/socialMediaService');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');

// ─── Normalise Post Item ──────────────────────────────────────────
function normalisePost(media) {
  if (!media) return null;

  // Detect media type: 1 = Image, 2 = Video, 8 = Carousel
  const isVideo = media.media_type === 2 || media.is_video || !!media.video_versions;
  const isCarousel = media.media_type === 8 || (Array.isArray(media.carousel_media) && media.carousel_media.length > 0);

  // Highest quality photo
  let highResImage = null;
  if (media.image_versions2?.candidates?.length > 0) {
    const sorted = [...media.image_versions2.candidates].sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
    highResImage = sorted[0]?.url;
  }
  highResImage = highResImage || media.display_url || media.thumbnail_src || null;

  // Best video stream (with audio prioritized: type 103)
  let videoUrl = null;
  if (isVideo && Array.isArray(media.video_versions)) {
    const type103 = media.video_versions.find(v => v.type === 103 && v.url);
    if (type103) {
      videoUrl = type103.url;
    } else {
      const validAudio = media.video_versions.filter(v => v.type !== 101 && v.type !== 102 && !v.url.includes('_dash_sep'));
      if (validAudio.length > 0) {
        validAudio.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
        videoUrl = validAudio[0].url;
      } else {
        videoUrl = media.video_versions[0]?.url || media.video_url;
      }
    }
  } else if (isVideo) {
    videoUrl = media.video_url || null;
  }

  // Carousel items
  let carouselItems = null;
  if (isCarousel && Array.isArray(media.carousel_media)) {
    carouselItems = media.carousel_media.map((item, idx) => {
      const itemIsVideo = item.media_type === 2 || !!item.video_versions;
      let itemImage = null;
      if (item.image_versions2?.candidates?.length > 0) {
        itemImage = item.image_versions2.candidates[0].url;
      }

      let itemVideo = null;
      if (itemIsVideo && item.video_versions?.length > 0) {
        const item103 = item.video_versions.find(v => v.type === 103 && v.url);
        itemVideo = item103 ? item103.url : item.video_versions[0].url;
      }

      return {
        index: idx + 1,
        type: itemIsVideo ? 'video' : 'image',
        imageUrl: itemImage || item.display_url,
        videoUrl: itemVideo,
        downloadUrl: itemIsVideo ? itemVideo : (itemImage || item.display_url),
        width: item.original_width || item.dimensions?.width,
        height: item.original_height || item.dimensions?.height,
      };
    });
  }

  return {
    id:            media.id || media.pk || media.code,
    code:          media.code || media.shortcode,
    type:          isCarousel ? 'carousel' : (isVideo ? 'video' : 'image'),
    caption:       media.caption?.text || media.accessibility_caption || media.description || '',
    likeCount:     media.like_count || media.edge_media_preview_like?.count || 0,
    commentCount:  media.comment_count || media.edge_media_to_comment?.count || 0,
    timestamp:     media.taken_at || media.taken_at_timestamp,
    imageUrl:      highResImage,
    videoUrl:      videoUrl,
    downloadUrl:   isVideo ? videoUrl : highResImage,
    carouselItems: carouselItems,
    username:      media.user?.username || media.owner?.username,
    userFullName:  media.user?.full_name || media.owner?.full_name,
    userProfilePic: media.user?.profile_pic_url,
  };
}

const freeScraper = require('../services/freeInstagramScraper');
const brightData = require('../services/brightDataInstagram');

/**
 * GET /api/posts/single/info?url=…
 * Resolves any Instagram Post link (/p/ or /reel/) with multi-tier provider chain:
 * Tier 1: Bright Data Post Scraper (High-reliability production integration)
 * Tier 2: Free Instagram Scraper (GraphQL / Embed)
 * Tier 3: yt-dlp engine fallback (for video posts)
 * Tier 4: Structured error response
 */
router.get('/single/info', anonLimiter, async (req, res) => {
  let { url } = req.query;

  if (!url) return res.status(400).json({ error: 'Instagram Post URL is required' });
  url = url.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please provide a valid Instagram post URL' });
  }

  // Tier 1: Bright Data Scraper API (Primary production provider)
  try {
    const bdResult = await brightData.fetchInstagramPost(url);
    if (bdResult.success && bdResult.post) {
      console.log(`[Posts] ✅ Resolved via Bright Data: ${bdResult.post.code || url}`);
      return res.json({
        success: true,
        post: bdResult.post,
        provider: 'brightdata',
        fromCache: !!bdResult.fromCache
      });
    }
  } catch (err) {
    console.warn('[Posts] Bright Data attempt failed:', err.message);
  }

  // Tier 2: 100% Free Scraper (handles photos, videos, and multi-slide carousels)
  try {
    const freeResult = await freeScraper.scrapePost(url);
    if (freeResult.success && freeResult.post) {
      console.log(`[Posts] ✅ Resolved via Free Scraper: ${url}`);
      return res.json({
        success: true,
        post: freeResult.post,
        provider: 'free_scraper'
      });
    }
  } catch (err) {
    console.warn('[Posts] Free scraper failed:', err.message);
  }

  // Tier 3: Fallback to socialMediaService (yt-dlp for video posts)
  try {
    const fallbackResult = await socialService.getSocialVideoInfo(url);
    if (fallbackResult.success && fallbackResult.video) {
      const v = fallbackResult.video;
      console.log(`[Posts] ✅ Resolved via yt-dlp fallback: ${url}`);
      return res.json({
        success: true,
        provider: 'ytdlp',
        post: {
          id:            v.id || 'post_' + Date.now(),
          code:          v.id || '',
          type:          'video',
          caption:       v.title || v.description || '',
          likeCount:     v.likeCount || 0,
          commentCount:  v.commentCount || 0,
          imageUrl:      v.thumbnail,
          videoUrl:      v.videoUrl,
          downloadUrl:   v.videoUrl,
          carouselItems: null,
          username:      v.uploader || 'instagram_user',
          userFullName:  v.uploader || 'Instagram User',
          userProfilePic: v.uploaderAvatar || null,
        }
      });
    }
  } catch (_) {}

  // Tier 4: Return clean structured error
  res.status(422).json({
    success: false,
    code: 'SCRAPER_FAILED',
    error: 'Could not fetch this Instagram post. Please verify that the post is public, accessible, and not deleted.',
    downloadUrl: `/api/download?url=${encodeURIComponent(url)}`,
  });
});

/**
 * GET /api/posts/:username
 * Returns Instagram posts (photos, carousels, videos) for a profile
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  // Try 100% Free Scraper first
  try {
    const freeRes = await freeScraper.scrapeUserPosts(cleanUsername);
    if (freeRes.success) {
      return res.json({
        success: true,
        posts: freeRes.posts || [],
        count: (freeRes.posts || []).length,
        isPrivate: !!freeRes.isPrivate,
        isRestricted: !!freeRes.isRestricted,
        requiresLogin: !!freeRes.requiresLogin,
        requiresChrome: !!freeRes.requiresChrome,
        message: freeRes.message || ''
      });
    }
  } catch (err) {
    console.warn('[Posts] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getFeed(cleanUsername);

  if (!result.success) {
    // Fallback to getProfile which includes posts
    const profileRes = await instagramAPI.getProfile(cleanUsername);
    if (profileRes.success) {
      const postsRaw = profileRes.data?.user_data?.edge_owner_to_timeline_media?.edges || [];
      const posts = postsRaw.map(e => normalisePost(e.node)).filter(Boolean);
      return res.json({ success: true, posts, count: posts.length });
    }
    return res.status(result.code || 500).json({ error: result.error || 'Failed to fetch posts' });
  }

  const raw = result.data;
  let items = [];

  if (Array.isArray(raw?.items)) {
    items = raw.items.map(i => i?.media || i).filter(Boolean);
  } else if (Array.isArray(raw?.data?.items)) {
    items = raw.data.items.map(i => i?.media || i).filter(Boolean);
  }

  const posts = items.map(normalisePost).filter(Boolean);
  res.json({ success: true, posts, count: posts.length });
});

module.exports = router;
