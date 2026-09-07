// Auto-install missing node_modules on cloud platforms like Azure
try {
  require('express');
} catch (_) {
  console.log('[Server Boot] Dependencies missing. Installing npm packages...');
  const { execSync } = require('child_process');
  const rootDir = require('path').join(__dirname, '..');
  try {
    execSync('npm install --omit=dev --no-audit --no-fund', { stdio: 'inherit', cwd: rootDir });
  } catch (err) {
    console.error('[Server Boot] Auto-install failed:', err.message);
  }
}

try { require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') }); } catch (_) {}
const express    = require('express');
const cors       = require('cors');
const path       = require('path');
const helmet     = require('helmet');
const compression = require('compression');
const config     = require('./config');

process.on('uncaughtException', (err) => {
  console.error('[FATAL ERROR] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL ERROR] Unhandled Rejection:', reason);
});

// ─── Validate critical env vars on startup ───────────────────────────────────
if (!process.env.RAPIDAPI_KEY || process.env.RAPIDAPI_KEY === 'your_rapidapi_key_here') {
  console.warn('\n⚠️  WARNING: RAPIDAPI_KEY not set. Instagram features will fail.\n');
}

const app = express();

// Disable tech stack finger-printing
app.disable('x-powered-by');

// Trust reverse proxy for accurate IP rate limiting
app.set('trust proxy', 1);

// ─── Security Headers ─────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // Allows CDN video/images loading
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  dnsPrefetchControl: { allow: true },
  frameguard: { action: 'sameorigin' },
  hidePoweredBy: true,
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  ieNoOpen: true,
  noSniff: true,
  originAgentCluster: true,
  permittedCrossDomainPolicies: { permittedPolicies: 'none' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  xssFilter: true,
}));

// Additional Security Headers
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Disable reverse-proxy (Nginx/Azure) response buffering for download routes
  // This ensures streaming downloads start instantly instead of buffering on proxy
  if (req.path.startsWith('/api/youtube/download') ||
      req.path.startsWith('/api/download') ||
      req.path.startsWith('/api/reels/download') ||
      req.path.startsWith('/api/social/download') ||
      req.path.startsWith('/api/facebook/download')) {
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
  }
  next();
});

// ─── Compression ─────────────────────────────────────────────────────────────
// Skip compression for video/audio/binary downloads — compressing already-compressed
// media wastes CPU and slows downloads. Only compress text responses.
app.use(compression({
  filter: (req, res) => {
    const ct = res.getHeader('Content-Type') || '';
    if (
      ct.includes('video/') ||
      ct.includes('audio/') ||
      ct.includes('application/octet-stream') ||
      ct.includes('image/')
    ) {
      return false; // Don't compress binary media
    }
    return compression.filter(req, res);
  },
  level: 6, // Balanced speed vs compression ratio for text
}));

// ─── Global Rate Limiter for all API routes ──────────────────────────────────
const { globalLimiter } = require('./middleware/rateLimit');
app.use('/api', globalLimiter);

// ─── CORS Configuration ───────────────────────────────────────────────────────
app.use(cors({
  origin: (origin, callback) => {
    // Allow same-origin, mobile apps, curl, and frontend requests
    callback(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json({ limit: '500kb' }));
app.use(express.urlencoded({ extended: true, limit: '500kb' }));

// ─── Request Logger (dev only) ───────────────────────────────────────────────
if (config.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - start;
      const color = res.statusCode >= 400 ? '\x1b[31m' : '\x1b[32m';
      console.log(`${color}${req.method}\x1b[0m ${req.path} ${res.statusCode} ${ms}ms`);
    });
    next();
  });
}

// ─── Serve Frontend Static Files ──────────────────────────────────────────────
const analyticsService = require('./services/analyticsService');

app.use((req, res, next) => {
  if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html') || req.path === '/blog' || req.path.startsWith('/blog/'))) {
    try { analyticsService.recordPageView({ path: req.path }); } catch (_) {}
  }
  next();
});

app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
  },
}));

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/profile',    require('./routes/profile'));
app.use('/api/stories',    require('./routes/stories'));
app.use('/api/highlights', require('./routes/highlights'));
app.use('/api/reels',      require('./routes/reels'));
app.use('/api/posts',      require('./routes/posts'));
app.use('/api/download',   require('./routes/download'));
app.use('/api/auth',       require('./routes/auth'));
app.use('/api/gather',     require('./routes/gather'));
app.use('/api/youtube',    require('./routes/youtube'));
app.use('/api/facebook',   require('./routes/facebook'));
app.use('/api/social',     require('./routes/social'));
app.use('/api/blog',       require('./routes/blog'));
app.use('/api/admin',      require('./routes/admin'));
app.use('/api/newsletter', require('./routes/newsletter'));

// ─── Clean Blog & Admin URL Routes ────────────────────────────────────────────
const blogService = require('./services/blogService');
const fs = require('fs');

// Admin panel route with no-cache headers to prevent stale UI
app.get(['/admin', '/admin.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, '..', 'frontend', 'admin.html'));
});

// Blog hub route
app.get('/blog', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'blog.html'));
});

// Single blog post route with SSR SEO Meta Injection
app.get('/blog/:slug', async (req, res, next) => {
  const { slug } = req.params;
  const postHtmlPath = path.join(__dirname, '..', 'frontend', 'blog-post.html');

  try {
    const post = await blogService.getPostBySlug(slug, true);
    if (!post || post.status !== 'published') {
      // Fall back to blog hub or next handler
      return res.redirect('/blog.html');
    }

    // Read blog-post.html template
    let html = await fs.promises.readFile(postHtmlPath, 'utf-8');

    // Dynamic SEO Metadata Injection
    const title = `${post.seo?.metaTitle || post.title} — MediaVault`;
    const desc = (post.seo?.metaDescription || post.excerpt || '').replace(/"/g, '&quot;');
    const pageUrl = `https://mediavault.social/blog/${post.slug}`;
    const imgUrl = post.coverImage || 'https://mediavault.social/assets/banner.jpg';
    const keywords = post.seo?.keywords || (Array.isArray(post.tags) ? post.tags.join(', ') : 'video downloader, instagram reel');

    const schemaLd = {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      "mainEntityOfPage": {
        "@type": "WebPage",
        "@id": pageUrl
      },
      "headline": post.title,
      "description": desc,
      "image": [imgUrl],
      "datePublished": post.createdAt,
      "dateModified": post.updatedAt || post.createdAt,
      "author": {
        "@type": "Person",
        "name": post.author || "MediaVault Team"
      },
      "publisher": {
        "@type": "Organization",
        "name": "MediaVault",
        "logo": {
          "@type": "ImageObject",
          "url": "https://mediavault.social/assets/banner.jpg"
        }
      }
    };

    // Replace meta tags in HTML template
    html = html
      .replace(/<title>.*?<\/title>/i, `<title>${title}</title>`)
      .replace(/<meta name="description" content=".*?" \/>/i, `<meta name="description" content="${desc}" />`)
      .replace(/<meta name="keywords" content=".*?" \/>/i, `<meta name="keywords" content="${keywords}" />`)
      .replace(/<link rel="canonical" href=".*?" \/>/i, `<link rel="canonical" href="${pageUrl}" />`)
      .replace(/<meta property="og:title" content=".*?" \/>/i, `<meta property="og:title" content="${title}" />`)
      .replace(/<meta property="og:description" content=".*?" \/>/i, `<meta property="og:description" content="${desc}" />`)
      .replace(/<meta property="og:url" content=".*?" \/>/i, `<meta property="og:url" content="${pageUrl}" />`)
      .replace(/<meta property="og:image" content=".*?" \/>/i, `<meta property="og:image" content="${imgUrl}" />`)
      .replace(/<meta name="twitter:title" content=".*?" \/>/i, `<meta name="twitter:title" content="${title}" />`)
      .replace(/<meta name="twitter:description" content=".*?" \/>/i, `<meta name="twitter:description" content="${desc}" />`)
      .replace(/<meta name="twitter:image" content=".*?" \/>/i, `<meta name="twitter:image" content="${imgUrl}" />`)
      .replace(/<!-- SSR_SCHEMA_PLACEHOLDER -->/, `<script type="application/ld+json">${JSON.stringify(schemaLd)}</script>`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    console.error('[Blog SSR Error]', err.message);
    res.sendFile(postHtmlPath);
  }
});

// ─── Sitemap Index ───────────────────────────────────────────────────────────
app.get('/sitemap-index.xml', (req, res) => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://mediavault.social/sitemap.xml</loc>
    <lastmod>${new Date().toISOString().split('T')[0]}</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://mediavault.social/sitemap-blog.xml</loc>
    <lastmod>${new Date().toISOString().split('T')[0]}</lastmod>
  </sitemap>
</sitemapindex>`;
  res.setHeader('Content-Type', 'application/xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(xml);
});

// ─── Dynamic Blog Sitemap ─────────────────────────────────────────────────────
app.get('/sitemap-blog.xml', (req, res) => {
  try {
    const { posts } = blogService.getPosts({ status: 'published', limit: 500 });
    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
    xml += `  <url>\n    <loc>https://mediavault.social/blog</loc>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>\n`;

    for (const p of posts) {
      const lastMod = p.updatedAt ? p.updatedAt.split('T')[0] : (p.createdAt ? p.createdAt.split('T')[0] : '2026-09-04');
      xml += `  <url>\n    <loc>https://mediavault.social/blog/${p.slug}</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;
    }

    xml += `</urlset>`;
    res.setHeader('Content-Type', 'application/xml');
    res.send(xml);
  } catch (err) {
    res.status(500).send('Error generating blog sitemap');
  }
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  const blogStats = (() => { try { return require('./services/blogService').getStats(); } catch(_) { return {}; } })();
  res.json({
    status:      'ok',
    service:     'MediaVault API',
    version:     '2.0.0',
    environment: config.NODE_ENV || 'production',
    timestamp:   new Date().toISOString(),
    uptime:      `${Math.floor(process.uptime() / 60)}m ${Math.floor(process.uptime() % 60)}s`,
    memory:      `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB`,
    blog: {
      totalPosts:     blogStats.totalPosts || 0,
      publishedPosts: blogStats.publishedPosts || 0,
      totalViews:     blogStats.totalViews || 0,
    },
    features:    ['instagram', 'youtube', 'facebook', 'tiktok', 'twitter', 'pinterest', 'blog', 'cms', 'newsletter'],
    cache:       require('./middleware/cache').getCacheStats(),
  });
});

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('/{*path}', (req, res) => {
  if (!req.path.startsWith('/api')) {
    res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html'));
  } else {
    res.status(404).json({ error: 'API endpoint not found' });
  }
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Automatic Temp Files Cleanup (Runs every 15 minutes) ─────────────────────
const TEMP_DIR = path.join(__dirname, 'temp_downloads');
function cleanStaleTempFiles() {
  try {
    const fs = require('fs');
    if (!fs.existsSync(TEMP_DIR)) return;
    const now = Date.now();
    const maxAge = 30 * 60 * 1000; // 30 minutes

    fs.readdir(TEMP_DIR, (err, files) => {
      if (err || !files) return;
      files.forEach(file => {
        if (file === '.gitkeep') return;
        const filePath = path.join(TEMP_DIR, file);
        fs.stat(filePath, (sErr, stats) => {
          if (!sErr && stats && (now - stats.mtimeMs > maxAge)) {
            fs.unlink(filePath, () => {});
          }
        });
      });
    });
  } catch (_) {}
}

// Initial clean and periodic schedule
cleanStaleTempFiles();
setInterval(cleanStaleTempFiles, 15 * 60 * 1000);

// ─── Start Server ─────────────────────────────────────────────────────────────
const chromeSupervisor = require('./services/chromeSupervisor');

const server = app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`
  ╔══════════════════════════════════════════╗
  ║          MediaVault API Server           ║
  ║   Running on http://0.0.0.0:${config.PORT}        ║
  ║   Environment: ${config.NODE_ENV.padEnd(24)}║
  ║   Features: Instagram · YouTube · FB    ║
  ╚══════════════════════════════════════════╝
  `);

  chromeSupervisor.ensureChrome().then(ok => {
    if (ok) console.log('[Server Boot] ✅ Dedicated CDP Chrome is online on port 9222');
  }).catch(() => {});
});

// Set generous socket timeouts for large 4K / 1080p video transfers
server.timeout = 10 * 60 * 1000;          // 10 minutes
server.keepAliveTimeout = 65 * 1000;      // 65 seconds
server.headersTimeout = 66 * 1000;        // 66 seconds

// ─── Graceful Shutdown ────────────────────────────────────────────────────────
process.on('SIGTERM', () => {
  console.log('\n[Server] SIGTERM received — graceful shutdown...');
  server.close(() => {
    console.log('[Server] Closed. Bye!');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('\n[Server] SIGINT received — graceful shutdown...');
  server.close(() => process.exit(0));
});

module.exports = app;
