const express = require('express');
const router = express.Router();
const blogService = require('../services/blogService');

/**
 * GET /api/blog/posts
 * Retrieve published blog posts with filtering, search, and pagination
 */
router.get('/posts', (req, res) => {
  try {
    const { category, tag, search, page, limit, sort } = req.query;
    const result = blogService.getPosts({
      status: 'published',
      category,
      tag,
      search,
      page,
      limit,
      sort
    });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[Blog Route] Error fetching posts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve blog posts' });
  }
});

/**
 * GET /api/blog/posts/:slug
 * Retrieve a single blog post by slug, increment views, and fetch related posts
 */
router.get('/posts/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const post = await blogService.getPostBySlug(slug, true);

    if (!post || post.status !== 'published') {
      return res.status(404).json({ error: 'Post not found' });
    }

    const related = blogService.getRelatedPosts(post.slug, post.category, 3);

    res.json({
      success: true,
      post,
      related
    });
  } catch (err) {
    console.error('[Blog Route] Error fetching post:', err.message);
    res.status(500).json({ error: 'Failed to retrieve blog post' });
  }
});

/**
 * GET /api/blog/categories
 * Retrieve all categories with active post count
 */
router.get('/categories', (req, res) => {
  try {
    const categories = blogService.getCategories();
    res.json({ success: true, categories });
  } catch (err) {
    console.error('[Blog Route] Error fetching categories:', err.message);
    res.status(500).json({ error: 'Failed to retrieve categories' });
  }
});

/**
 * GET /api/blog/tags
 * Retrieve all unique tags
 */
router.get('/tags', (req, res) => {
  try {
    const tags = blogService.getTags();
    res.json({ success: true, tags });
  } catch (err) {
    console.error('[Blog Route] Error fetching tags:', err.message);
    res.status(500).json({ error: 'Failed to retrieve tags' });
  }
});

/**
 * GET /api/blog/featured
 * Retrieve featured posts for hero highlights
 */
router.get('/featured', (req, res) => {
  try {
    const featured = blogService.getFeaturedPosts(3);
    res.json({ success: true, featured });
  } catch (err) {
    console.error('[Blog Route] Error fetching featured posts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve featured posts' });
  }
});

/**
 * GET /api/blog/recent
 * Retrieve recent posts for cross-promotion widgets
 */
router.get('/recent', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 4;
    const recent = blogService.getRecentPosts(limit);
    res.json({ success: true, recent });
  } catch (err) {
    console.error('[Blog Route] Error fetching recent posts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve recent posts' });
  }
});

module.exports = router;
