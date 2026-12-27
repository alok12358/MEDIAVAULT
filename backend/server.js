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
  next();
});

// ─── Compression ─────────────────────────────────────────────────────────────
// Binary media responses (video, audio, downloads) must NEVER be gzip-compressed.
// Compressing an already-compressed MP4/MP3 wastes CPU and inflates TTFB.
// HTML, JSON, and CSS responses retain normal compression behaviour.
app.use(compression({
  filter: (req, res) => {
    // Skip compression for any download/stream route path
    const p = req.path || '';
    if (
      p.includes('/download') ||
      p.includes('/stream') ||
      p.includes('/audio') ||
      p.includes('/proxy') ||
      p.includes('/reels/download') ||
      p.includes('/social/download') ||
      p.includes('/facebook/download') ||
      p.includes('/tiktok/download')
    ) {
      return false;
    }
    // Skip compression when the response Content-Type is media
    const ct = res.getHeader('Content-Type') || '';
    if (
      ct.startsWith('video/') ||
      ct.startsWith('audio/') ||
      ct === 'application/octet-stream'
    ) {
      return false;
    }
    // Use default compression filter for all other responses
    return compression.filter(req, res);
  },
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

// ─── Domain Canonicalization (www -> non-www 301 Permanent Redirect) ─────────
app.use((req, res, next) => {
  const host = req.headers.host || '';
  if (host.startsWith('www.')) {
    const cleanHost = host.replace(/^www\./i, '');
    return res.redirect(301, `https://${cleanHost}${req.originalUrl}`);
  }
  next();
});

// ─── Dedicated Clean Platform Landing Pages (Must run before express.static) ─
const platformPages = {
  '/instagram-reels-downloader': 'instagram-reels-downloader.html',
  '/instagram-video-downloader': 'instagram-video-downloader.html',
  '/instagram-story-downloader': 'instagram-story-downloader.html',
  '/instagram-highlights-downloader': 'instagram-highlights-downloader.html',
  '/youtube-video-downloader': 'youtube-video-downloader.html',
  '/youtube-shorts-downloader': 'youtube-shorts-downloader.html',
  '/tiktok-video-downloader': 'tiktok-video-downloader.html',
  '/facebook-video-downloader': 'facebook-video-downloader.html',
  '/facebook-story-downloader': 'facebook-story-downloader.html',
  '/twitter-video-downloader': 'twitter-video-downloader.html',
  '/pinterest-video-downloader': 'pinterest-video-downloader.html',
  // YouTube Tools Ecosystem
  '/youtube-tools': 'youtube-tools.html',
  '/youtube-thumbnail-downloader': 'youtube-thumbnail-downloader.html',
  '/youtube-tag-extractor': 'youtube-tag-extractor.html',
  '/youtube-metadata-viewer': 'youtube-metadata-viewer.html',
  '/youtube-keyword-finder': 'youtube-keyword-finder.html',
  '/youtube-title-generator': 'youtube-title-generator.html',
  '/youtube-description-generator': 'youtube-description-generator.html',
  '/youtube-money-calculator': 'youtube-money-calculator.html',
  '/youtube-channel-id-finder': 'youtube-channel-id-finder.html',
  '/youtube-link-viewer': 'youtube-link-viewer.html',
};

const pageSeo = require('./utils/pageSeo');
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const redirect = pageSeo.canonicalRedirect(req.originalUrl, platformPages);
  if (redirect) return res.redirect(301, redirect);
  next();
});

for (const [routePath, fileName] of Object.entries(platformPages)) {
  app.get(routePath, (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'frontend', fileName));
  });
}

// ─── Legacy 301 Permanent Redirects to Clean URLs (Preserve Query Params) ─────
const legacyRedirects = {
  '/reels': '/instagram-reels-downloader',
  '/reels.html': '/instagram-reels-downloader',
  '/posts': '/instagram-video-downloader',
  '/posts.html': '/instagram-video-downloader',
  '/stories': '/instagram-story-downloader',
  '/stories.html': '/instagram-story-downloader',
  '/highlights': '/instagram-highlights-downloader',
  '/highlights.html': '/instagram-highlights-downloader',
  '/youtube': '/youtube-video-downloader',
  '/youtube.html': '/youtube-video-downloader',
  '/facebook': '/facebook-video-downloader',
  '/facebook.html': '/facebook-video-downloader',
  '/fb-story': '/facebook-story-downloader',
  '/fb-story.html': '/facebook-story-downloader',
  '/fb-stories': '/facebook-story-downloader',
  '/facebook-story': '/facebook-story-downloader',
  '/tiktok': '/tiktok-video-downloader',
  '/tiktok.html': '/tiktok-video-downloader',
  '/twitter': '/twitter-video-downloader',
  '/twitter.html': '/twitter-video-downloader',
  '/pinterest': '/pinterest-video-downloader',
  '/pinterest.html': '/pinterest-video-downloader',
};

for (const [oldPath, newPath] of Object.entries(legacyRedirects)) {
  app.get(oldPath, (req, res) => {
    const queryIdx = req.originalUrl.indexOf('?');
    const queryString = queryIdx !== -1 ? req.originalUrl.substring(queryIdx) : '';
    return res.redirect(301, newPath + queryString);
  });
}

// ─── Legal & Trust Routes ────────────────────────────────────────────────────
app.get(['/terms', '/terms.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'terms.html')));
app.get(['/dmca', '/dmca.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'dmca.html')));
app.get(['/about', '/about.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'about.html')));
app.get(['/privacy', '/privacy.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'privacy.html')));
app.get(['/support', '/support.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'support.html')));

// ─── Clean Blog & Admin URL Routes (Must run before express.static) ────────────
const blogService = require('./services/blogService');
const fs = require('fs');

// Clean SEO 301 Permanent Redirect for legacy query URLs
app.get(['/blog-post', '/blog-post.html'], (req, res) => {
  const { slug } = req.query;
  if (slug) {
    return res.redirect(301, `/blog/${encodeURIComponent(slug)}`);
  }
  return res.redirect(301, '/blog');
});

// Single blog post route with Full-Body SSR & Schema.org Rich Snippets
app.get('/blog/:slug', async (req, res, next) => {
  if (req.params.slug === 'feed.xml') return next();
  const { slug } = req.params;
  const postHtmlPath = path.join(__dirname, '..', 'frontend', 'blog-post.html');

  try {
    const post = await blogService.getPostBySlug(slug);
    if (!post || post.status !== 'published') {
      res.status(404);
      return res.sendFile(path.join(__dirname, '..', 'frontend', '404.html'));
    }

    // Read blog-post.html template
    let html = await fs.promises.readFile(postHtmlPath, 'utf-8');

    // Dynamic SEO Metadata
    const {escapeHtml, jsonLd} = pageSeo;
    const title = pageSeo.postTitle(post);
    const desc = pageSeo.postDescription(post);
    const pageUrl = post.seo?.canonicalUrl || `https://mediavault.social/blog/${encodeURIComponent(post.slug)}`;
    const imgUrl = pageSeo.coverUrl(post.seo?.ogImage || post.coverImage);
    const keywords = post.seo?.keywords || (Array.isArray(post.tags) ? post.tags.join(', ') : 'video downloader, instagram reel');
    const schemaType = ['Article', 'NewsArticle'].includes(post.seo?.schemaType) ? post.seo.schemaType : 'BlogPosting';
    const categoryName = (post.category || 'Guides').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    const formattedDate = new Date(post.createdAt).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });

    const authorName = post.author || 'MediaVault Team';
    const isTeam = /(?:team|mediavault|staff|editors)/i.test(authorName);
    const schemas = [
      {
        "@context": "https://schema.org",
        "@type": schemaType,
        "mainEntityOfPage": {
          "@type": "WebPage",
          "@id": pageUrl
        },
        "headline": post.title,
        "description": desc,
        "image": [imgUrl],
        "datePublished": post.createdAt,
        "dateModified": post.updatedAt || post.createdAt,
        "articleSection": categoryName,
        "keywords": keywords,
        "author": {
          "@type": isTeam ? "Organization" : "Person",
          "name": authorName,
          ...(isTeam ? { url: 'https://mediavault.social/about.html' } : {})
        },
        "publisher": {
          "@type": "Organization",
          "name": "MediaVault",
          "url": "https://mediavault.social",
          "logo": {
            "@type": "ImageObject",
            "url": "https://mediavault.social/assets/vault/logo.svg"
          }
        }
      },
      {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://mediavault.social/" },
          { "@type": "ListItem", "position": 2, "name": "Blog", "item": "https://mediavault.social/blog" },
          { "@type": "ListItem", "position": 3, "name": (post.title || "Article").trim(), "item": pageUrl }
        ]
      }
    ];

    // Auto-extract genuine FAQ items for Google Rich Snippets (only from the FAQ section)
    const faqSection = (post.content || '').split(/<h2[^>]*>.*?(?:FAQ|Frequently Asked Questions).*?<\/h2>/i)[1] || '';
    const faqMatches = [...faqSection.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gi)];
    if (faqMatches.length > 0) {
      const faqEntities = faqMatches.slice(0, 8).map(m => ({
        "@type": "Question",
        "name": m[1].replace(/<[^>]*>/g, '').trim(),
        "acceptedAnswer": {
          "@type": "Answer",
          "text": m[2].replace(/<[^>]*>/g, '').trim()
        }
      }));
      schemas.push({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": faqEntities
      });
    }

    // Meta tags injection in <head>
    html = html
      .replace(/<title>.*?<\/title>/i, () => `<title>${escapeHtml(title)}</title>`)
      .replace(/<meta name="description" content=".*?" \/>/i, () => `<meta name="description" content="${escapeHtml(desc)}" />`)
      .replace(/<meta name="keywords" content=".*?" \/>/i, () => `<meta name="keywords" content="${escapeHtml(keywords)}" />`)
      .replace(/<link rel="canonical" href=".*?" \/>/i, () => `<link rel="canonical" href="${escapeHtml(pageUrl)}" />`)
      .replace(/<meta property="og:title" content=".*?" \/>/i, () => `<meta property="og:title" content="${escapeHtml(title)}" />`)
      .replace(/<meta property="og:description" content=".*?" \/>/i, () => `<meta property="og:description" content="${escapeHtml(desc)}" />`)
      .replace(/<meta property="og:url" content=".*?" \/>/i, () => `<meta property="og:url" content="${escapeHtml(pageUrl)}" />`)
      .replace(/<meta property="og:image" content=".*?" \/>/i, () => `<meta property="og:image" content="${escapeHtml(imgUrl)}" />`)
      .replace(/<meta name="twitter:title" content=".*?" \/>/i, () => `<meta name="twitter:title" content="${escapeHtml(title)}" />`)
      .replace(/<meta name="twitter:description" content=".*?" \/>/i, () => `<meta name="twitter:description" content="${escapeHtml(desc)}" />`)
      .replace(/<meta name="twitter:image" content=".*?" \/>/i, () => `<meta name="twitter:image" content="${escapeHtml(imgUrl)}" />`)
      .replace(/<!-- SSR_SCHEMA_PLACEHOLDER -->/, () => `<script type="application/ld+json" id="post-schema-jsonld" data-ssr>${jsonLd(schemas)}</script>`);

    // Full-Body SSR Pre-rendering (Crawlers get 100% article content on initial HTTP request)
    html = html
      .replace(/(<div\b[^>]*id="author-name"[^>]*>)[^<]*/, (_, tag) => tag + escapeHtml(authorName))
      .replace(/(<div\b[^>]*id="author-role"[^>]*>)[^<]*/, (_, tag) => tag + escapeHtml(post.authorRole || 'Contributor'))
      .replace(/(<span id="post-views">)[^<]*/, (_, tag) => tag + '👁️ ' + (Number(post.views) || 0) + ' views')
      .replace('itemtype="https://schema.org/Person"', () => isTeam ? 'itemtype="https://schema.org/Organization"' : 'itemtype="https://schema.org/Person"')
      .replace(/<img [^>]*id="post-cover"[^>]*>/i, () => `<img src="${escapeHtml(pageSeo.coverUrl(post.coverImage || imgUrl))}" alt="${escapeHtml(post.title)}" class="post-featured-image" id="post-cover" itemprop="image" decoding="async">`)
      .replace(/<h1\b[^>]*id="post-title"[^>]*>[\s\S]*?<\/h1>/i, () => `<h1 id="post-title" class="post-title" itemprop="headline">${escapeHtml(post.title)}</h1>`)
      .replace(/<a\b[^>]*id="crumb-category"[^>]*>[\s\S]*?<\/a>/i, () => `<a href="/blog/category/${encodeURIComponent(post.category || '')}" id="crumb-category">${escapeHtml(categoryName)}</a>`)
      .replace(/<span\b[^>]*id="crumb-title"[^>]*>[\s\S]*?<\/span>/i, () => `<span id="crumb-title" style="color:var(--text-primary); font-weight:700;">${escapeHtml(post.title)}</span>`)
      .replace(/<span\b[^>]*id="post-category-badge"[^>]*>[\s\S]*?<\/span>/i, () => `<span class="post-badge" id="post-category-badge" itemprop="articleSection">${escapeHtml(categoryName)}</span>`)
      .replace(/<time\b[^>]*id="post-date"[^>]*>[\s\S]*?<\/time>/i, () => `<time id="post-date" itemprop="datePublished" datetime="${escapeHtml(post.createdAt)}">📅 ${formattedDate}</time>`)
      .replace(/<span\b[^>]*id="post-read-time"[^>]*>[\s\S]*?<\/span>/i, () => `<span id="post-read-time">⏱️ ${escapeHtml(post.readTime || '4 min read')}</span>`)
      .replace(/<div\b[^>]*id="post-content"[^>]*>[\s\S]*?<\/div>\s*<!-- ═══════════ IN-ARTICLE DOWNLOADER CTA/i, () => `<div class="post-body" id="post-content" itemprop="articleBody">\n${post.content || `<p>${escapeHtml(post.excerpt)}</p>`}\n</div>\n\n          <!-- ═══════════ IN-ARTICLE DOWNLOADER CTA`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    console.error('[Blog SSR Error]', err.message);
    res.status(500).sendFile(postHtmlPath);
  }
});

// One source of truth for crawlable blog pages, categories and filtered views.
const { blogListing } = require('./utils/blogListing');
app.get(['/blog', '/blog/category/:slug'], async (req, res, next) => {
  try {
    const template = await fs.promises.readFile(path.join(__dirname, '..', 'frontend', 'blog.html'), 'utf8');
    const result = blogListing(blogService, template, req.params.slug, req.query);
    if (result.status === 301) return res.redirect(301, result.location);
    if (result.status === 404) return res.status(404).sendFile(path.join(__dirname, '..', 'frontend', '404.html'));
    res.type('html').send(result.html);
  } catch (err) {
    next(err);
  }
});

// Admin panel route with no-cache headers to prevent stale UI
app.get(['/admin', '/admin.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, '..', 'frontend', 'admin.html'));
});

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
app.use('/api/youtube/tools', require('./routes/youtubeTools'));
app.use('/api/facebook',   require('./routes/facebook'));
app.use('/api/social',     require('./routes/social'));
app.use('/api/blog',       require('./routes/blog'));
app.use('/api/admin',      require('./routes/admin'));
app.use('/api/newsletter', require('./routes/newsletter'));

// ─── Dynamic Search Engine Sitemaps & Feeds (Must run before express.static) ─
app.get('/sitemap.xml', (req, res) => {
  try {
    const { posts } = blogService.getPosts({ status: 'published', limit: 50000 });
    const categories = blogService.getCategories();
    
    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
    
    // Use the editorial change date for substantial updates only. Never use the server boot or crawl date.
    const staticPages = [
      { loc: 'https://mediavault.social/', lastmod: '2026-12-27', changefreq: 'daily', priority: '1.0' },
      { loc: 'https://mediavault.social/instagram-reels-downloader', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.95' },
      { loc: 'https://mediavault.social/instagram-video-downloader', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/profile.html', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/instagram-story-downloader', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/youtube-video-downloader', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.95' },
      { loc: 'https://mediavault.social/youtube-shorts-downloader', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/tiktok-video-downloader', changefreq: 'daily', priority: '0.95' },
      { loc: 'https://mediavault.social/facebook-video-downloader', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/facebook-story-downloader', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/twitter-video-downloader', changefreq: 'daily', priority: '0.85' },
      { loc: 'https://mediavault.social/pinterest-video-downloader', changefreq: 'daily', priority: '0.85' },
      // YouTube Tools Ecosystem
      { loc: 'https://mediavault.social/youtube-tools', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.9' },
      { loc: 'https://mediavault.social/youtube-thumbnail-downloader', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-tag-extractor', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-metadata-viewer', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-keyword-finder', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-title-generator', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-description-generator', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-money-calculator', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-channel-id-finder', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/youtube-link-viewer', changefreq: 'weekly', priority: '0.85' },
      { loc: 'https://mediavault.social/blog', lastmod: '2026-12-27', changefreq: 'daily', priority: '0.95' },
      { loc: 'https://mediavault.social/about.html', changefreq: 'monthly', priority: '0.7' },
      { loc: 'https://mediavault.social/support.html', changefreq: 'monthly', priority: '0.7' },
      { loc: 'https://mediavault.social/privacy.html', changefreq: 'monthly', priority: '0.6' },
      { loc: 'https://mediavault.social/terms.html', changefreq: 'monthly', priority: '0.6' },
      { loc: 'https://mediavault.social/dmca.html', changefreq: 'monthly', priority: '0.6' },
    ];

    for (const pg of staticPages) {
      xml += `  <url>\n    <loc>${pg.loc}</loc>\n${pg.lastmod ? `    <lastmod>${pg.lastmod}</lastmod>\n` : ''}    <changefreq>${pg.changefreq}</changefreq>\n    <priority>${pg.priority}</priority>\n  </url>\n`;
    }

    xml += pageSeo.blogEntries(posts, categories);
    xml += `</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(xml);
  } catch (err) {
    console.error('[Sitemap] Error generating dynamic sitemap.xml:', err.message);
    res.status(500).send('Error generating sitemap');
  }
});

app.get('/sitemap-blog.xml', (req, res) => {
  try {
    const { posts } = blogService.getPosts({ status: 'published', limit: 50000 });
    const categories = blogService.getCategories();
    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
    xml += `  <url>\n    <loc>https://mediavault.social/blog</loc>\n    <lastmod>2026-12-27</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.95</priority>\n  </url>\n`;

    xml += pageSeo.blogEntries(posts, categories);
    xml += `</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(xml);
  } catch (err) {
    res.status(500).send('Error generating blog sitemap');
  }
});

app.get('/sitemap-index.xml', (req, res) => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://mediavault.social/sitemap.xml</loc>
  </sitemap>
</sitemapindex>`;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.send(xml);
});

// ─── RSS 2.0 Feed for Search Engines & News Readers ───────────────────────────
app.get(['/rss.xml', '/feed.xml', '/blog/feed.xml'], (req, res) => {
  try {
    const { posts } = blogService.getPosts({ status: 'published', limit: 50 });
    const buildDate = new Date().toUTCString();

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n`;
    xml += `  <channel>\n`;
    xml += `    <title>MediaVault Blog — Tech, Video Guides &amp; Social Growth</title>\n`;
    xml += `    <link>https://mediavault.social/blog</link>\n`;
    xml += `    <description>Latest tutorials on downloading HD videos with audio, AI video tools, and social media algorithm hacks.</description>\n`;
    xml += `    <language>en-us</language>\n`;
    xml += `    <lastBuildDate>${buildDate}</lastBuildDate>\n`;
    xml += `    <atom:link href="https://mediavault.social/rss.xml" rel="self" type="application/rss+xml" />\n`;

    for (const p of posts) {
      const pubDate = new Date(p.createdAt || Date.now()).toUTCString();
      const cleanDesc = (p.excerpt || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
      const cleanTitle = (p.title || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
      xml += `    <item>\n`;
      xml += `      <title>${cleanTitle}</title>\n`;
      xml += `      <link>https://mediavault.social/blog/${p.slug}</link>\n`;
      xml += `      <guid isPermaLink="true">https://mediavault.social/blog/${p.slug}</guid>\n`;
      xml += `      <description>${cleanDesc}</description>\n`;
      xml += `      <pubDate>${pubDate}</pubDate>\n`;
      xml += `      <category>${pageSeo.escapeHtml(p.category || 'Tech')}</category>\n`;
      xml += `    </item>\n`;
    }

    xml += `  </channel>\n`;
    xml += `</rss>`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(xml);
  } catch (err) {
    res.status(500).send('Error generating RSS feed');
  }
});

// ─── Search Engine Webmaster Verification Routes ─────────────────────────────
app.get('/google5642c7bd82bf96c8.html', (req, res) => {
  res.type('text/html').send('google-site-verification: google5642c7bd82bf96c8.html');
});

// IndexNow Key Verification (for Bing, Yandex, Seznam instant indexing)
const INDEXNOW_KEY = '7c9a4b3d8e1f2a5c9e4b7d1a3f6e8b2c';

app.get(`/${INDEXNOW_KEY}.txt`, (req, res) => {
  res.type('text/plain').send(INDEXNOW_KEY);
});

// ─── Automated Search Engine Ping & IndexNow Submission ──────────────────────
app.get('/api/seo/ping', async (req, res) => {
  const results = [];
  const { posts } = blogService.getPosts({ status: 'published', limit: 30 });

  // 1. Submit via IndexNow (Bing, Yandex, Seznam, Naver)
  try {
    const urls = posts.map(p => `https://mediavault.social/blog/${p.slug}`);
    urls.unshift('https://mediavault.social/blog');
    urls.unshift('https://mediavault.social/');
    for (const route of Object.keys(platformPages)) {
      if (route !== '/instagram-highlights-downloader') urls.push('https://mediavault.social' + route);
    }
    urls.push('https://mediavault.social/profile.html');
    urls.push('https://mediavault.social/about.html');
    urls.push('https://mediavault.social/support.html');
    urls.push('https://mediavault.social/privacy.html');
    urls.push('https://mediavault.social/terms.html');
    urls.push('https://mediavault.social/dmca.html');

    const inRes = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: 'mediavault.social',
        key: INDEXNOW_KEY,
        keyLocation: `https://mediavault.social/${INDEXNOW_KEY}.txt`,
        urlList: urls
      })
    });
    results.push({ engine: 'IndexNow (Bing & Partners)', status: inRes.status, submittedUrls: urls.length });
  } catch (err) {
    results.push({ engine: 'IndexNow', error: err.message });
  }

  res.json({
    success: true,
    sitemap: 'https://mediavault.social/sitemap.xml',
    rss: 'https://mediavault.social/rss.xml',
    results
  });
});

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
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      // Versioned assets can be reused across tools without another round trip.
      const versioned = /[?&]v=[0-9.]+(?:&|$)/.test(res.req.originalUrl);
      const lifetime = versioned ? 86400 : /\.(js|css)$/.test(filePath) ? 0 : 3600;
      res.setHeader('Cache-Control', 'public, max-age=' + lifetime + ', must-revalidate');
    }
  },
}));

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

// ─── 404 Not Found Handler (Returns genuine HTTP 404) ─────────────────────────
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  res.status(404).sendFile(path.join(__dirname, '..', 'frontend', '404.html'));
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
