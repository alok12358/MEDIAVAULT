const rateLimit = require('express-rate-limit');

/**
 * Global rate limiter to prevent denial-of-service / bot flood
 */
const globalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120, // 120 req/min per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests from this IP. Please wait a moment.',
    retryAfter: 60,
  },
});

/**
 * Rate limiter for anonymous users — 40 requests per minute
 */
const anonLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests. Please slow down or sign in for higher limits.',
    retryAfter: 60,
  },
  skip: (req) => !!req.user, // Skip if authenticated
});

/**
 * Rate limiter for authenticated users — 120 requests per minute
 */
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Rate limit exceeded. Please wait before making more requests.',
    retryAfter: 60,
  },
});

/**
 * Strict limiter for download endpoints — 15 downloads per minute
 */
const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Download limit reached. Please wait 1 minute before downloading more.',
    retryAfter: 60,
  },
});

/**
 * Strict brute-force protection for Auth routes (Login / Register)
 * Max 10 attempts per 15 minutes per IP
 */
const authBruteForceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many login attempts. For security reasons, please wait 15 minutes before trying again.',
    retryAfter: 900,
  },
});

module.exports = {
  globalLimiter,
  anonLimiter,
  authLimiter,
  downloadLimiter,
  authBruteForceLimiter,
};
