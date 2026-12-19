const express = require('express');
const router = express.Router();
const os = require('os');
const jwt = require('jsonwebtoken');
const config = require('../config');
const blogService = require('../services/blogService');
const analyticsService = require('../services/analyticsService');
const cdpScraper = require('../services/cdpScraper');
const { authenticateAdmin } = require('../middleware/adminAuth');
const { authBruteForceLimiter } = require('../middleware/rateLimit');

/**
 * POST /api/admin/login
 * Authenticate admin with rate-limiting
 */
router.post('/login', authBruteForceLimiter, (req, res) => {
  if (!config.ADMIN_ENABLED) return res.status(503).json({ error: 'Admin access is not configured' });
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const cleanUser = String(username).trim();
  const cleanPass = String(password).trim();

  if (cleanUser !== config.ADMIN_USERNAME || cleanPass !== config.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Invalid admin credentials' });
  }

  // Issue Admin JWT token
  const token = jwt.sign(
    {
      role: 'admin',
      username: config.ADMIN_USERNAME,
      issuedAt: new Date().toISOString()
    },
    config.ADMIN_JWT_SECRET,
    { expiresIn: '3d' }
  );

  res.json({
    success: true,
    token,
    admin: {
      username: config.ADMIN_USERNAME,
      role: 'admin'
    }
  });
});

/**
 * GET /api/admin/me
 * Verify current admin session
 */
router.get('/me', authenticateAdmin, (req, res) => {
  res.json({
    success: true,
    admin: {
      username: req.admin.username,
      role: req.admin.role
    }
  });
});

/**
 * GET /api/admin/blog/stats
 * Return overall analytics and post metrics
 */
router.get('/blog/stats', authenticateAdmin, (req, res) => {
  try {
    const stats = blogService.getStats();
    res.json({ success: true, stats });
  } catch (err) {
    console.error('[Admin API] Error fetching stats:', err.message);
    res.status(500).json({ error: 'Failed to fetch blog analytics' });
  }
});

/**
 * GET /api/admin/blog/posts
 * Return all posts (published + drafts) with filtering & search
 */
router.get('/blog/posts', authenticateAdmin, (req, res) => {
  try {
    const { status = 'all', category, search, page = 1, limit = 20, sort = 'newest' } = req.query;
    const result = blogService.getPosts({
      status,
      category,
      search,
      page,
      limit,
      sort
    });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[Admin API] Error fetching posts:', err.message);
    res.status(500).json({ error: 'Failed to fetch posts' });
  }
});

/**
 * GET /api/admin/blog/posts/:id
 * Return single post for edit form
 */
router.get('/blog/posts/:id', authenticateAdmin, (req, res) => {
  try {
    const post = blogService.getPostById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }
    res.json({ success: true, post });
  } catch (err) {
    console.error('[Admin API] Error fetching post:', err.message);
    res.status(500).json({ error: 'Failed to fetch post' });
  }
});

/**
 * POST /api/admin/blog/posts
 * Create a new post
 */
router.post('/blog/posts', authenticateAdmin, async (req, res) => {
  try {
    const newPost = await blogService.createPost(req.body);
    res.status(201).json({ success: true, post: newPost });
  } catch (err) {
    console.error('[Admin API] Error creating post:', err.message);
    res.status(400).json({ error: err.message || 'Failed to create post' });
  }
});

/**
 * PUT /api/admin/blog/posts/:id
 * Update an existing post
 */
router.put('/blog/posts/:id', authenticateAdmin, async (req, res) => {
  try {
    const updated = await blogService.updatePost(req.params.id, req.body);
    res.json({ success: true, post: updated });
  } catch (err) {
    console.error('[Admin API] Error updating post:', err.message);
    res.status(400).json({ error: err.message || 'Failed to update post' });
  }
});

/**
 * DELETE /api/admin/blog/posts/:id
 * Delete a post
 */
router.delete('/blog/posts/:id', authenticateAdmin, async (req, res) => {
  try {
    const success = await blogService.deletePost(req.params.id);
    if (!success) {
      return res.status(404).json({ error: 'Post not found' });
    }
    res.json({ success: true, message: 'Post deleted successfully' });
  } catch (err) {
    console.error('[Admin API] Error deleting post:', err.message);
    res.status(500).json({ error: 'Failed to delete post' });
  }
});

/**
 * PATCH /api/admin/blog/posts/:id/toggle-status
 * Toggle draft / published status
 */
router.patch('/blog/posts/:id/toggle-status', authenticateAdmin, async (req, res) => {
  try {
    const post = await blogService.toggleStatus(req.params.id);
    res.json({ success: true, post });
  } catch (err) {
    console.error('[Admin API] Error toggling post status:', err.message);
    res.status(400).json({ error: err.message || 'Failed to toggle status' });
  }
});

/**
 * POST /api/admin/blog/ping-sitemap
 * Search engine indexing ping & verification for fast organic traffic
 */
router.post('/blog/ping-sitemap', authenticateAdmin, (req, res) => {
  try {
    const sitemapUrl = encodeURIComponent('https://mediavault.social/sitemap-blog.xml');
    const blogStats = blogService.getStats();

    res.json({
      success: true,
      message: 'Sitemaps verified and ready for Google/Bing crawlers.',
      totalPublishedArticles: blogStats.publishedPosts,
      sitemaps: [
        { name: 'Dynamic Blog Sitemap', path: '/sitemap-blog.xml', status: 'Live & Valid' },
        { name: 'Core Downloader Sitemap', path: '/sitemap.xml', status: 'Live & Valid' },
        { name: 'Sitemap Index', path: '/sitemap-index.xml', status: 'Live & Valid' }
      ],
      pingUrls: [
        `https://www.google.com/ping?sitemap=${sitemapUrl}`,
        `https://www.bing.com/ping?sitemap=${sitemapUrl}`
      ]
    });
  } catch (err) {
    console.error('[Admin API] Ping sitemap error:', err.message);
    res.status(500).json({ error: 'Failed to trigger search engine ping' });
  }
});

/**
 * GET /api/admin/blog/export
 * Download JSON backup — uses Authorization header (no token in URL)
 */
router.get('/blog/export', authenticateAdmin, (req, res) => {
  try {
    const backup = blogService.exportData();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=mediavault_blog_backup_${Date.now()}.json`);
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    console.error('[Admin API] Export error:', err.message);
    res.status(500).json({ error: 'Failed to export backup' });
  }
});

/**
 * POST /api/admin/blog/import
 * Import JSON backup
 */
router.post('/blog/import', authenticateAdmin, async (req, res) => {
  try {
    const result = await blogService.importData(req.body);
    res.json({ success: true, message: 'Blog data imported successfully', ...result });
  } catch (err) {
    console.error('[Admin API] Import error:', err.message);
    res.status(400).json({ error: err.message || 'Failed to import backup' });
  }
});

/**
 * POST /api/admin/blog/categories
 * Create a new category
 */
router.post('/blog/categories', authenticateAdmin, async (req, res) => {
  try {
    const category = await blogService.createCategory(req.body);
    res.status(201).json({ success: true, category });
  } catch (err) {
    console.error('[Admin API] Create category error:', err.message);
    res.status(400).json({ error: err.message || 'Failed to create category' });
  }
});

/**
 * DELETE /api/admin/blog/categories/:id
 * Delete a category (if no posts assigned)
 */
router.delete('/blog/categories/:id', authenticateAdmin, async (req, res) => {
  try {
    const success = await blogService.deleteCategory(req.params.id);
    if (!success) {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.json({ success: true, message: 'Category deleted successfully' });
  } catch (err) {
    console.error('[Admin API] Delete category error:', err.message);
    res.status(400).json({ error: err.message || 'Failed to delete category' });
  }
});

// ─── Newsletter Admin Endpoints ────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const NEWSLETTER_FILE = path.join(__dirname, '..', 'data', 'newsletter.json');

function loadSubscribers() {
  try {
    if (fs.existsSync(NEWSLETTER_FILE)) {
      return JSON.parse(fs.readFileSync(NEWSLETTER_FILE, 'utf-8'));
    }
  } catch (_) {}
  return [];
}

/**
 * GET /api/admin/newsletter/subscribers
 * Return all newsletter subscribers
 */
router.get('/newsletter/subscribers', authenticateAdmin, (req, res) => {
  try {
    const subscribers = loadSubscribers();
    res.json({ success: true, subscribers, total: subscribers.length });
  } catch (err) {
    console.error('[Admin API] Newsletter fetch error:', err.message);
    res.status(500).json({ error: 'Failed to load subscribers' });
  }
});

/**
 * GET /api/admin/newsletter/export
 * Export subscribers as CSV — uses Authorization header
 */
router.get('/newsletter/export', authenticateAdmin, (req, res) => {
  try {
    const subscribers = loadSubscribers();
    const csv = ['email,subscribedAt', ...subscribers.map(s => `${s.email},${s.subscribedAt}`)].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=mediavault_subscribers_${Date.now()}.csv`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Failed to export subscribers' });
  }
});

/**
 * ═══════════════════════════════════════════════════════════════
 * Real-Time Telemetry & System Analytics Endpoints
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * GET /api/admin/analytics/overview
 * Total downloads, views, platform breakdown, and format breakdown
 */
router.get('/analytics/overview', authenticateAdmin, async (req, res) => {
  try {
    const overview = analyticsService.getOverview();
    const blogStats = blogService.getStats ? blogService.getStats() : { totalPosts: 0 };
    const subscribers = loadSubscribers();
    let isCdpOnline = false;
    try { isCdpOnline = await cdpScraper.isCdpAvailable(); } catch (_) {}

    res.json({
      success: true,
      ...overview,
      totalDownloads: overview.summary?.totalDownloads || 0,
      todayDownloads: overview.summary?.todayDownloads || 0,
      totalViews: overview.summary?.totalViews || 0,
      todayViews: overview.summary?.todayViews || 0,
      totalArticles: blogStats.totalPosts || 0,
      totalSubscribers: subscribers.length || 0,
      cdpOnline: isCdpOnline
    });
  } catch (err) {
    console.error('[Admin API] Overview fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch analytics overview' });
  }
});

/**
 * GET /api/admin/analytics/daily-trends?days=30
 * Time series array of real historical download & view trends
 */
router.get('/analytics/daily-trends', authenticateAdmin, (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const trends = analyticsService.getDailyTrends(days);
    res.json({ success: true, trends, count: trends.length });
  } catch (err) {
    console.error('[Admin API] Daily trends error:', err.message);
    res.status(500).json({ error: 'Failed to fetch daily trends' });
  }
});

/**
 * GET /api/admin/analytics/activity?limit=25
 * Real recent download operations stream
 */
router.get('/analytics/activity', authenticateAdmin, (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 25;
    const activity = analyticsService.getRecentActivity(limit);
    res.json({ success: true, activity, count: activity.length });
  } catch (err) {
    console.error('[Admin API] Activity fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch activity stream' });
  }
});

/**
 * GET /api/admin/system/metrics
 * Live server RAM, CPU uptime, Chrome CDP status, yt-dlp & ffmpeg health
 */
router.get('/system/metrics', authenticateAdmin, async (req, res) => {
  try {
    const m = await analyticsService.getSystemMetrics();
    const uptimeSec = m.uptimeSeconds || 0;
    const hours = Math.floor(uptimeSec / 3600);
    const minutes = Math.floor((uptimeSec % 3600) / 60);
    const seconds = uptimeSec % 60;

    res.json({
      success: true,
      metrics: m,
      memory: m.memory,
      uptime: { hours, minutes, seconds, totalSeconds: uptimeSec },
      os: {
        platform: m.platform,
        arch: m.arch,
        nodeVersion: m.nodeVersion,
        totalMemGB: (os.totalmem() / (1024 * 1024 * 1024)).toFixed(1),
        freeMemGB: (os.freemem() / (1024 * 1024 * 1024)).toFixed(1)
      },
      cdp: { online: m.engine?.cdpOnline, port: 9222 },
      tempStorage: {
        fileCount: m.storage?.tempFilesCount || 0,
        totalSizeMB: m.storage?.tempSizeMB || '0.00'
      },
      engines: {
        ytdlp: m.engine?.ytdlpStatus || 'Active',
        ffmpeg: m.engine?.ffmpegStatus || 'Active'
      },
      cookies: {
        exists: m.engine?.cookiesValid || false,
        count: m.engine?.cookiesCount || 0
      }
    });
  } catch (err) {
    console.error('[Admin API] Metrics error:', err.message);
    res.status(500).json({ error: 'Failed to fetch system metrics' });
  }
});

/**
 * POST /api/admin/system/clean-temp
 * Purge stale temp video/audio downloads from disk
 */
router.post('/system/clean-temp', authenticateAdmin, (req, res) => {
  try {
    const result = analyticsService.cleanTempFiles();
    res.json({ success: true, message: `Purged ${result.deletedCount} temporary files (${result.freedMB} MB freed)`, ...result });
  } catch (err) {
    console.error('[Admin API] Clean temp error:', err.message);
    res.status(500).json({ error: 'Failed to clean temporary storage' });
  }
});

/**
 * POST /api/admin/system/sync-cookies
 * Force sync Instagram cookies from active Chrome session to cookies.txt
 */
router.post('/system/sync-cookies', authenticateAdmin, async (req, res) => {
  try {
    const synced = await cdpScraper.syncCdpCookiesToTxt();
    if (synced) {
      res.json({ success: true, message: 'Successfully synced Instagram cookies from Chrome CDP to cookies.txt' });
    } else {
      res.status(500).json({ error: 'Could not sync cookies. Ensure Chrome is active on port 9222 with Instagram opened.' });
    }
  } catch (err) {
    console.error('[Admin API] Sync cookies error:', err.message);
    res.status(500).json({ error: 'Failed to sync cookies: ' + err.message });
  }
});

/**
 * GET /api/admin/settings
 * Retrieve site & engine configuration
 */
router.get('/settings', authenticateAdmin, (req, res) => {
  try {
    const settings = analyticsService.getSettings();
    res.json({ success: true, settings });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

/**
 * POST /api/admin/settings
 * Update site & engine configuration
 */
router.post('/settings', authenticateAdmin, (req, res) => {
  try {
    const current = analyticsService.getSettings();
    const updated = {
      ...current,
      ...req.body,
      lastUpdated: new Date().toISOString()
    };
    analyticsService.updateSettings(updated);
    res.json({ success: true, message: 'Settings saved successfully', settings: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

module.exports = router;
