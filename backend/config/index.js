require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

const { randomBytes } = require('node:crypto');
const userSecret = process.env.JWT_SECRET;
const adminSecret = process.env.ADMIN_JWT_SECRET;
const adminPassword = process.env.ADMIN_PASSWORD;
const adminEnabled = Boolean(process.env.ADMIN_USERNAME && adminPassword?.length >= 12 && adminSecret?.length >= 32 && adminSecret !== userSecret);

module.exports = {
  PORT: process.env.PORT || process.env.WEBSITES_PORT || 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  
  // RapidAPI Config
  RAPIDAPI_KEY: process.env.RAPIDAPI_KEY || 'YOUR_RAPIDAPI_KEY_HERE',
  RAPIDAPI_HOST: process.env.RAPIDAPI_HOST || 'instagram-scraper-stable-api.p.rapidapi.com',
  
  // JWT Config
  JWT_SECRET: userSecret && userSecret.length >= 32 && !userSecret.startsWith('change_this') ? userSecret : randomBytes(48).toString('hex'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  
  // Cache Config
  CACHE_TTL: parseInt(process.env.CACHE_TTL) || 300, // 5 minutes
  
  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: 60 * 1000, // 1 minute
  RATE_LIMIT_MAX_ANON: 30,         // 30 requests/min for anonymous
  RATE_LIMIT_MAX_AUTH: 100,        // 100 requests/min for authenticated

  // CORS
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',

  // Admin CMS Config
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || '',
  ADMIN_PASSWORD: adminPassword || '',
  ADMIN_JWT_SECRET: adminEnabled ? adminSecret : randomBytes(48).toString('hex'),
  ADMIN_ENABLED: adminEnabled,
};

