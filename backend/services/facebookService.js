const axios = require('axios');

// ─── Facebook Video Service — Free scraper approach ───────────────────────────
// Works by parsing the FB video page HTML to extract CDN video URLs
// Only works for PUBLIC videos/reels

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/**
 * Extract video download links from a public Facebook video/reel URL
 * @param {string} url - Facebook video URL
 */
async function getFBVideoInfo(url) {
  try {
    if (!isFBUrl(url)) {
      return { success: false, error: 'Invalid Facebook URL', code: 400 };
    }

    // Normalize URL
    const normalizedUrl = normalizeFBUrl(url);

    // Fetch the FB page as a mobile browser for easier parsing
    const mobileUrl = normalizedUrl.replace('www.facebook.com', 'm.facebook.com');

    const response = await axios.get(mobileUrl, {
      headers: {
        'User-Agent':       UA,
        'Accept-Language':  'en-US,en;q=0.9',
        'Accept':           'text/html,application/xhtml+xml',
        'Cache-Control':    'no-cache',
      },
      timeout: 20000,
      maxRedirects: 5,
    });

    const html = response.data;

    // Extract video URLs from the page HTML
    const hdUrl  = extractVideoUrl(html, 'hd');
    const sdUrl  = extractVideoUrl(html, 'sd');
    const title  = extractTitle(html);
    const thumb  = extractThumbnail(html);

    if (!hdUrl && !sdUrl) {
      return {
        success: false,
        error:   'Could not extract video. The video may be private or unavailable.',
        code:    404,
      };
    }

    const links = [];
    if (hdUrl) links.push({ label: 'HD Video', url: hdUrl, quality: 'HD', type: 'video' });
    if (sdUrl) links.push({ label: 'SD Video', url: sdUrl, quality: 'SD', type: 'video' });

    return {
      success: true,
      video: {
        title:     title || 'Facebook Video',
        thumbnail: thumb || null,
        url:       normalizedUrl,
        links,
      },
    };
  } catch (err) {
    console.error('[Facebook] getFBVideoInfo error:', err.message);
    if (err.response?.status === 404) {
      return { success: false, error: 'Facebook video not found.', code: 404 };
    }
    if (err.response?.status === 403 || err.message?.includes('private')) {
      return { success: false, error: 'This video is private. Only public videos can be downloaded.', code: 403 };
    }
    return { success: false, error: 'Failed to fetch Facebook video. Try again.', code: 500 };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isFBUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.includes('facebook.com') || parsed.hostname.includes('fb.com') || parsed.hostname.includes('fb.watch');
  } catch {
    return false;
  }
}

function normalizeFBUrl(url) {
  try {
    const u = new URL(url);
    // Remove tracking params
    ['fbclid', 'ref', 'mibextid'].forEach(p => u.searchParams.delete(p));
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Extract video URL from FB page HTML using regex patterns
 */
function extractVideoUrl(html, quality = 'hd') {
  const patterns = quality === 'hd' ? [
    /"hd_src":"([^"]+)"/,
    /"hd_src_no_ratelimit":"([^"]+)"/,
    /hd_src\\u003A\\u0022([^\\]+)\\u0022/,
    /"playable_url_quality_hd":"([^"]+)"/,
  ] : [
    /"sd_src":"([^"]+)"/,
    /"sd_src_no_ratelimit":"([^"]+)"/,
    /"playable_url":"([^"]+)"/,
    /sd_src\\u003A\\u0022([^\\]+)\\u0022/,
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match && match[1]) {
      return decodeURIComponent(
        match[1]
          .replace(/\\/g, '')
          .replace(/\\u0026/g, '&')
          .replace(/\\u003D/g, '=')
      );
    }
  }
  return null;
}

function extractTitle(html) {
  const patterns = [
    /<title>([^<]+)<\/title>/,
    /"og:title" content="([^"]+)"/,
    /"title":"([^"]+)"/,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) return decodeHTMLEntities(m[1].trim());
  }
  return null;
}

function extractThumbnail(html) {
  const patterns = [
    /"og:image" content="([^"]+)"/,
    /"thumbnailUrl":"([^"]+)"/,
    /"preferred_thumbnail":\{"uri":"([^"]+)"/,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) return m[1].replace(/\\/g, '');
  }
  return null;
}

function decodeHTMLEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

module.exports = { getFBVideoInfo, isFBUrl };
