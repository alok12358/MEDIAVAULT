const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/posts/:username
 * Returns recent posts grid for a public profile
 */
router.get('/:username', anonLimiter, cacheMiddleware('posts'), async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  const result = await instagramAPI.getPosts(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data?.data || result.data || {};
  const items = raw?.items || raw?.edge_owner_to_timeline_media?.edges || [];

  const posts = items.map((item) => {
    const node = item.node || item;
    return {
      id: node.id || node.pk,
      code: node.shortcode || node.code,
      url: `https://www.instagram.com/p/${node.shortcode || node.code}/`,
      type: node.media_type === 2 ? 'video' : (node.__typename === 'GraphSidecar' || node.media_type === 8) ? 'carousel' : 'image',
      thumbnailUrl: node.display_url || node.image_versions2?.candidates?.[0]?.url || node.thumbnail_url,
      videoUrl: node.video_url || node.video_versions?.[0]?.url || null,
      caption: node.edge_media_to_caption?.edges?.[0]?.node?.text || node.caption?.text || '',
      likeCount: node.edge_liked_by?.count || node.like_count || 0,
      commentCount: node.edge_media_to_comment?.count || node.comment_count || 0,
      timestamp: node.taken_at_timestamp || node.taken_at,
      isVideo: node.is_video || node.media_type === 2,
      carouselCount: node.edge_sidecar_to_children?.edges?.length || null,
    };
  });

  res.json({ success: true, posts, count: posts.length });
});

/**
 * GET /api/posts/single?url=...
 * Returns single post data by URL
 */
router.get('/single/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Post URL is required' });
  }

  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please provide a valid Instagram URL' });
  }

  const result = await instagramAPI.getMediaByUrl(url);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data?.data || result.data || {};
  const item = raw?.items?.[0] || raw;

  const post = {
    id: item.id || item.pk,
    code: item.code || item.shortcode,
    type: item.media_type === 2 ? 'video' : item.media_type === 8 ? 'carousel' : 'image',
    thumbnailUrl: item.image_versions2?.candidates?.[0]?.url || item.display_url,
    videoUrl: item.video_versions?.[0]?.url || null,
    caption: item.caption?.text || '',
    likeCount: item.like_count || 0,
    commentCount: item.comment_count || 0,
    timestamp: item.taken_at,
    username: item.user?.username,
    userProfilePic: item.user?.profile_pic_url,
    // Carousel support
    carouselItems: item.carousel_media?.map(m => ({
      id: m.id,
      type: m.media_type === 2 ? 'video' : 'image',
      url: m.video_versions?.[0]?.url || m.image_versions2?.candidates?.[0]?.url,
      thumbnailUrl: m.image_versions2?.candidates?.[0]?.url,
    })) || null,
  };

  res.json({ success: true, post });
});

module.exports = router;
