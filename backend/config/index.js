require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

module.exports = {
  PORT: process.env.PORT || process.env.WEBSITES_PORT || (process.env.NODE_ENV === 'production' ? 8080 : 5000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  
  // RapidAPI Config
  RAPIDAPI_KEY: process.env.RAPIDAPI_KEY || 'YOUR_RAPIDAPI_KEY_HERE',
  RAPIDAPI_HOST: process.env.RAPIDAPI_HOST || 'instagram-scraper-stable-api.p.rapidapi.com',
  
  // JWT Config
  JWT_SECRET: process.env.JWT_SECRET || 'instávault_super_secret_key_2024_change_in_prod',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  
  // Cache Config
  CACHE_TTL: parseInt(process.env.CACHE_TTL) || 300, // 5 minutes
  
  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: 60 * 1000, // 1 minute
  RATE_LIMIT_MAX_ANON: 30,         // 30 requests/min for anonymous
  RATE_LIMIT_MAX_AUTH: 100,        // 100 requests/min for authenticated

  // CORS
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',
};
