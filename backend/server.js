require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const express    = require('express');
const cors       = require('cors');
const path       = require('path');
const helmet     = require('helmet');
const compression = require('compression');
const config     = require('./config');

// ─── Validate critical env vars on startup ───────────────────────────────────
if (!process.env.RAPIDAPI_KEY || process.env.RAPIDAPI_KEY === 'your_rapidapi_key_here') {
  console.warn('\n⚠️  WARNING: RAPIDAPI_KEY not set. Instagram features will fail.\n');
}

const app = express();

// ─── Security Headers ─────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // Disable CSP so our frontend can load CDN resources
  crossOriginEmbedderPolicy: false,
}));

// ─── Compression ─────────────────────────────────────────────────────────────
app.use(compression());

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: config.NODE_ENV === 'production'
    ? [config.FRONTEND_URL]
    : '*',
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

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
  maxAge: config.NODE_ENV === 'production' ? '1d' : 0,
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

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status:    'ok',
    service:   'MediaVault API',
    version:   '2.0.0',
    timestamp: new Date().toISOString(),
    features:  ['instagram', 'youtube', 'facebook'],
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

// ─── Start Server ─────────────────────────────────────────────────────────────
const server = app.listen(config.PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════╗
  ║          MediaVault API Server           ║
  ║   Running on http://localhost:${config.PORT}      ║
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
