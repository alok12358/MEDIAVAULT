require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

module.exports = {
  PORT: process.env.PORT || process.env.WEBSITES_PORT || 5000,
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

  // Admin CMS Config
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin_mediavault',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'Vault@2026#SecureAdmin',
  ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET || 'mv_adm_sec_9e2d3f74a81c60b5e47a9821d3f65b82',

  // Bright Data Config
  BRIGHTDATA_API_TOKEN: process.env.BRIGHTDATA_API_TOKEN || process.env.BRIGHTDATA_API_KEY || '',
  BRIGHTDATA_PROFILE_DATASET_ID: process.env.BRIGHTDATA_PROFILE_DATASET_ID || 'gd_l1vikfch901nx3by4',
  BRIGHTDATA_POST_DATASET_ID: process.env.BRIGHTDATA_POST_DATASET_ID || 'gd_lk5ns7kz21pck8jpis',
  BRIGHTDATA_REEL_DATASET_ID: process.env.BRIGHTDATA_REEL_DATASET_ID || 'gd_lyclm20il4r5helnj',
  BRIGHTDATA_STORY_DATASET_ID: process.env.BRIGHTDATA_STORY_DATASET_ID || '',
};

