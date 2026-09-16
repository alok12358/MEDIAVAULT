/**
 * MediaVault — Download Timing Logger
 *
 * Attaches lightweight timing instrumentation to download responses.
 * Records: platform, route, format, first_byte_ms, total_ms, bytes_sent,
 *          approx_throughput_kbps.
 *
 * NEVER logs: signed CDN URLs, cookies, authentication tokens, or any
 *             query parameters that may contain credentials.
 */

/**
 * Sanitize a URL for safe logging — strips all query params and truncates path.
 */
function sanitizeUrlForLog(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '[no-url]';
  try {
    const u = new URL(rawUrl);
    u.search = '';
    const p = u.pathname.length > 80 ? u.pathname.slice(0, 80) + '…' : u.pathname;
    return `${u.hostname}${p}`;
  } catch (_) {
    return String(rawUrl).replace(/[?#].*/, '').slice(0, 60);
  }
}

/**
 * Express middleware factory. Wraps a download route with timing instrumentation.
 *
 * Usage:
 *   const { downloadLogger } = require('../middleware/downloadLogger');
 *   router.get('/download', downloadLimiter, downloadLogger({ platform: 'youtube' }), async (req, res) => { ... });
 */
function downloadLogger(opts = {}) {
  const platform = opts.platform || 'unknown';

  return function(req, res, next) {
    const requestStart = Date.now();
    let firstByteMs = null;
    let bytesSent = 0;

    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    res.write = function(chunk, ...args) {
      if (firstByteMs === null) {
        firstByteMs = Date.now() - requestStart;
      }
      if (chunk) {
        bytesSent += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk || '');
      }
      return originalWrite(chunk, ...args);
    };

    res.end = function(chunk, ...args) {
      if (chunk && typeof chunk !== 'function') {
        if (firstByteMs === null) firstByteMs = Date.now() - requestStart;
        bytesSent += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk || '');
      }
      return originalEnd(chunk, ...args);
    };

    res.on('finish', () => {
      const totalMs = Date.now() - requestStart;
      const throughputKbps = totalMs > 0 ? Math.round((bytesSent * 8) / totalMs) : 0;

      // Only include safe, non-sensitive format info from query params
      const rawFormat = req.query.formatId || req.query.type || req.query.format || '';
      const safeFormat = String(rawFormat).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'default';

      const logLine = {
        ts: new Date().toISOString(),
        platform,
        route: req.path,
        format: safeFormat,
        status: res.statusCode,
        first_byte_ms: firstByteMs !== null ? firstByteMs : totalMs,
        total_ms: totalMs,
        bytes_sent: bytesSent,
        approx_throughput_kbps: throughputKbps,
      };

      // Only log actual media responses — skip JSON errors
      const ct = res.getHeader('Content-Type') || '';
      if (ct.startsWith('video/') || ct.startsWith('audio/') || (res.statusCode === 200 && bytesSent > 10000)) {
        console.log('[DL-TIMING]', JSON.stringify(logLine));
      }
    });

    next();
  };
}

module.exports = { downloadLogger, sanitizeUrlForLog };
