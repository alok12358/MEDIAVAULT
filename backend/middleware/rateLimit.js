const rateLimit = require('express-rate-limit');

/**
 * Rate limiter for anonymous users — 30 requests per minute
 */
const anonLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests. Please slow down or sign in for higher limits.',
    retryAfter: 60,
  },
  skip: (req) => !!req.user, // Skip if authenticated
});

/**
 * Rate limiter for authenticated users — 100 requests per minute
 */
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Rate limit exceeded. Please wait before making more requests.',
    retryAfter: 60,
  },
});

/**
 * Strict limiter for download endpoints — 10 downloads per minute
 */
const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Download limit reached. Please wait 1 minute before downloading more.',
    retryAfter: 60,
  },
});

module.exports = { anonLimiter, authLimiter, downloadLimiter };
