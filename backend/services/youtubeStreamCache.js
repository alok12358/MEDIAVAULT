/**
 * MediaVault — YouTube Resolved Stream Cache
 * 
 * Short-lived, bounded in-process LRU cache for resolved YouTube Google Video CDN URLs.
 * Eliminates duplicate extraction between /api/youtube/info and /api/youtube/download.
 * 
 * Requirements:
 * - TTL: 180 seconds (3 minutes)
 * - Maximum keys: 1000 (prevents memory bloat)
 * - Validates YouTube CDN URL expiry timestamps (expire=\d+)
 * - Never logs or exposes signed URLs or auth tokens
 */

let NodeCache = null;
try {
  NodeCache = require('node-cache');
} catch (_) {}

// 180s TTL, check expired keys every 30s, max 1000 keys
const cache = NodeCache ? new NodeCache({ stdTTL: 180, checkperiod: 30, maxKeys: 1000 }) : null;

/**
 * Build a safe, deterministic cache key
 */
function buildKey(videoId, formatId, type = 'video') {
  const cleanId = String(videoId || '').trim();
  const cleanFmt = String(formatId || 'default').trim();
  const cleanType = String(type || 'video').trim();
  return `${cleanId}:${cleanFmt}:${cleanType}`;
}

/**
 * Extract expiration Unix timestamp from a Google Video signed URL
 */
function extractExpiration(url) {
  if (!url || typeof url !== 'string') return 0;
  const match = url.match(/[?&]expire=(\d+)/i);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Check if a cached stream entry is expired or near expiry (within 60s)
 */
function isExpired(entry) {
  if (!entry) return true;
  if (entry.expiresAt && entry.expiresAt > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    // Expired if current time is within 60s of URL expiry
    if (nowSec >= (entry.expiresAt - 60)) {
      return true;
    }
  }
  return false;
}

/**
 * Retrieve cached stream info for a video format
 * @returns {object|null} Cached stream data or null if miss/expired
 */
function getStreamInfo(videoId, formatId, type = 'video') {
  if (!cache || !videoId) return null;
  const key = buildKey(videoId, formatId, type);
  const entry = cache.get(key);

  if (!entry) {
    return null;
  }

  if (isExpired(entry)) {
    cache.del(key);
    return null;
  }

  return entry;
}

/**
 * Store resolved stream URLs in cache
 */
function setStreamInfo(videoId, formatId, type = 'video', data = {}) {
  if (!cache || !videoId || !data) return false;
  if (!data.videoUrl && !data.audioUrl) return false;

  const key = buildKey(videoId, formatId, type);

  // Compute earliest expiration from available URLs
  const vExp = extractExpiration(data.videoUrl);
  const aExp = extractExpiration(data.audioUrl);
  const expiresAt = (vExp > 0 && aExp > 0) ? Math.min(vExp, aExp) : (vExp || aExp || 0);

  const entry = {
    videoId: String(videoId),
    formatId: String(formatId || 'default'),
    type: String(type || 'video'),
    videoUrl: data.videoUrl || null,
    audioUrl: data.audioUrl || null,
    videoItag: data.videoItag || (data.videoUrl ? data.videoUrl.match(/itag=(\d+)/)?.[1] : null),
    audioItag: data.audioItag || (data.audioUrl ? data.audioUrl.match(/itag=(\d+)/)?.[1] : null),
    videoClen: data.videoClen || (data.videoUrl ? parseInt(data.videoUrl.match(/clen=(\d+)/)?.[1] || '0', 10) : 0),
    audioClen: data.audioClen || (data.audioUrl ? parseInt(data.audioUrl.match(/clen=(\d+)/)?.[1] || '0', 10) : 0),
    isDASH: !!(data.videoUrl && data.audioUrl),
    expiresAt,
    createdAt: Date.now(),
  };

  // Reaching node-cache's key limit must not fail the entire media lookup.
  if (!cache.has(key) && cache.getStats().keys >= 1000) {
    const oldest = cache.keys()[0];
    if (oldest) cache.del(oldest);
  }
  cache.set(key, entry);
  return true;
}

/**
 * Invalidate all cached formats for a video ID
 */
function invalidate(videoId) {
  if (!cache || !videoId) return;
  const prefix = `${String(videoId).trim()}:`;
  const keys = cache.keys();
  for (const k of keys) {
    if (k.startsWith(prefix)) {
      cache.del(k);
    }
  }
}

/**
 * Get cache stats for monitoring
 */
function getStats() {
  if (!cache) return { enabled: false };
  return {
    enabled: true,
    ...cache.getStats(),
  };
}

module.exports = {
  buildKey,
  getStreamInfo,
  setStreamInfo,
  isExpired,
  invalidate,
  getStats,
};
