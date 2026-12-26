/**
 * ═══════════════════════════════════════════════════════════════
 * MediaVault Security Utilities
 * SSRF Prevention, Command Injection Defense, Path Traversal Defense
 * ═══════════════════════════════════════════════════════════════
 */

const path = require('path');

// Private and reserved IP ranges (SSRF prevention)
const BLOCKED_IP_PREFIXES = [
  '127.',        // Loopback
  '10.',         // Private class A
  '192.168.',    // Private class C
  '169.254.',    // Link-local / AWS & Cloud Metadata (169.254.169.254)
  '0.0.0.0',
  'localhost',
  '::1',
  'fc00:',       // Unique local address
  'fe80:',       // Link-local address
];

// Windows reserved filenames (DoS / device file locking prevention)
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

/**
 * Validates that a URL is a legitimate public web URL (Prevents SSRF attacks)
 */
function isSafeUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  const trimmed = urlStr
    .replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '')
    .trim();
  
  // Guard against command injection flag arguments (e.g. '--exec', '-o')
  if (trimmed.startsWith('-')) return false;

  try {
    const parsed = new URL(trimmed);

    // Only allow HTTP and HTTPS
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return false;
    }

    const hostname = parsed.hostname.toLowerCase();

    // Block localhost, private IPs, and cloud metadata services
    for (const prefix of BLOCKED_IP_PREFIXES) {
      if (hostname === prefix || hostname.startsWith(prefix) || hostname.endsWith(`.${prefix}`)) {
        return false;
      }
    }

    // Check for private class B (172.16.0.0 – 172.31.255.255)
    const match = hostname.match(/^172\.(\d+)\./);
    if (match) {
      const octet = parseInt(match[1], 10);
      if (octet >= 16 && octet <= 31) return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Sanitizes a filename to prevent Path Traversal and illegal character attacks
 */
function sanitizeFilename(filename, fallback = 'mediavault_download') {
  if (!filename || typeof filename !== 'string') return fallback;

  let clean = path.basename(filename.trim());

  // Remove path traversal, control characters, and dangerous punctuation
  clean = clean
    .replace(/\0/g, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, '_')
    .trim()
    .substring(0, 80);

  // Check against Windows reserved device names
  const baseWithoutExt = clean.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED.has(baseWithoutExt) || !clean) {
    clean = fallback;
  }

  return clean || fallback;
}

/**
 * Sanitizes yt-dlp formatId to prevent command injection
 */
function sanitizeFormatId(formatId) {
  if (!formatId || typeof formatId !== 'string') return null;
  const clean = formatId.trim();
  if (!/^[a-zA-Z0-9_+./[\]<= -]{1,80}$/.test(clean)) return null;
  if (clean.startsWith('-')) return null;
  return clean;
}

/**
 * Sanitizes requested media type
 */
function sanitizeMediaType(type) {
  if (type === 'audio' || type === 'mp3') return 'audio';
  return 'video';
}

/**
 * Checks if a URL belongs to a list of allowed CDN domains
 */
function isAllowedHost(urlStr, allowedHostsList) {
  if (!isSafeUrl(urlStr)) return false;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return allowedHostsList.some(allowed => allowed.includes('.') && (host === allowed || host.endsWith(`.${allowed}`)));
  } catch {
    return false;
  }
}

module.exports = {
  isSafeUrl,
  sanitizeFilename,
  sanitizeFormatId,
  sanitizeMediaType,
  isAllowedHost,
};
