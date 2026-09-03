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
app.use(compression());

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
app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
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

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status:    'ok',
    service:   'MediaVault API',
    version:   '2.0.0',
    timestamp: new Date().toISOString(),
    features:  ['instagram', 'youtube', 'facebook', 'tiktok', 'twitter', 'pinterest'],
    cache:     require('./middleware/cache').getCacheStats(),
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

// Auto-configure NGINX 300s timeouts on Linux to prevent 504 Gateway Timeouts
if (process.platform === 'linux') {
  try {
    const { exec } = require('child_process');
    exec(`sudo sed -i '/proxy_read_timeout/d' /etc/nginx/sites-available/* /etc/nginx/conf.d/* 2>/dev/null; sudo sed -i '/proxy_pass http/a \\        proxy_read_timeout 300s;\\n        proxy_connect_timeout 300s;\\n        proxy_send_timeout 300s;' /etc/nginx/sites-available/* 2>/dev/null; sudo nginx -s reload 2>/dev/null`, (err) => {
      if (!err) console.log('[Server] NGINX timeouts configured to 300s');
    });
  } catch (_) {}
}

// ─── Start Server ─────────────────────────────────────────────────────────────
const server = app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`
  ╔══════════════════════════════════════════╗
  ║          MediaVault API Server           ║
  ║   Running on http://0.0.0.0:${config.PORT}        ║
  ║   Environment: ${config.NODE_ENV.padEnd(24)}║
  ║   Features: Instagram · YouTube · FB    ║
  ╚══════════════════════════════════════════╝
  `);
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
