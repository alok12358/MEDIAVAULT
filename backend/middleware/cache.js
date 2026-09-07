const NodeCache = require('node-cache');

// TTL: 10 minutes, check period: 2 minutes
const cache = new NodeCache({ stdTTL: 600, checkperiod: 120 });

/**
 * Cache middleware factory
 * @param {string} keyPrefix - Prefix for cache key
 * @param {Function} keyFn - Function to derive cache key from req
 * @param {number} ttl - Optional TTL override in seconds
 */
function cacheMiddleware(keyPrefix, keyFn = (req) => req.params.username, ttl = 300) {
  return (req, res, next) => {
    const cacheKey = `${keyPrefix}:${keyFn(req)}`;
    const cached = cache.get(cacheKey);

    if (cached) {
      console.log(`[Cache] HIT — ${cacheKey}`);
      return res.json({ ...cached, fromCache: true });
    }

    // Intercept res.json to cache the response
    const originalJson = res.json.bind(res);
    res.json = (data) => {
      if (res.statusCode === 200 && data && !data.error) {
        cache.set(cacheKey, data, ttl);
        console.log(`[Cache] SET — ${cacheKey}`);
      }
      return originalJson(data);
    };

    next();
  };
}

/**
 * Manually delete a cache entry
 */
function invalidateCache(keyPrefix, identifier) {
  const cacheKey = `${keyPrefix}:${identifier}`;
  cache.del(cacheKey);
}

/**
 * Get cache stats
 */
function getCacheStats() {
  return cache.getStats();
}

module.exports = { cacheMiddleware, invalidateCache, getCacheStats, cache };
