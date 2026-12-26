const axios = require('axios');
const config = require('../config');

// ─── Instagram API Pool (3 free APIs, auto-rotating fallback) ─────────────────
//
// Strategy: Try API[0] first. If quota exhausted (429/403), try API[1], then API[2].
// Each API has its own confirmed-working endpoint names.
//
// All three use the SAME RapidAPI key (they share your subscription).
//
const API_POOL = [
  {
    // ① Fast & Reliable — currently working (profile, reels, stories, highlights)
    host:    'instagram-api-fast-reliable-data-scraper.p.rapidapi.com',
    name:    'FastReliable',
    endpoints: {
      profile:    { path: 'profile',    params: (u)  => ({ username: u }) },
      reels:      { path: 'reels',      params: (id) => ({ user_id: id }), needsId: true },
      stories:    { path: 'stories',    params: (id) => ({ user_id: id }), needsId: true },
      highlights: { path: 'highlights', params: (id) => ({ user_id: id }), needsId: true },
      highlightItems: { path: 'highlight_stories', params: (id) => ({ highlight_id: id }) },
      followers:  { path: 'followers',  params: (id, cursor) => ({ user_id: id, ...(cursor ? { next_cursor: cursor } : {}) }), needsId: true },
      following:  { path: 'following',  params: (id, cursor) => ({ user_id: id, ...(cursor ? { next_cursor: cursor } : {}) }), needsId: true },
      feed:       { path: 'feed',       params: (id) => ({ user_id: id }), needsId: true },
    },
  },
  {
    // ② Instagram Scraper Stable API — primary (monthly quota may reset)
    host:    config.RAPIDAPI_HOST, // instagram-scraper-stable-api.p.rapidapi.com
    name:    'StableAPI',
    endpoints: {
      profile: { path: 'ig_get_fb_profile_hover.php', params: (u) => ({ username_or_url: u }) },
      reels:   { path: 'ig_get_fb_profile_hover.php', params: (u) => ({ username_or_url: u }) },
      // Stories/highlights not available on this API
    },
  },
  {
    // ③ Instagram28 — third fallback (different free quota)
    host:    'instagram28.p.rapidapi.com',
    name:    'Instagram28',
    endpoints: {
      profile: { path: 'user_info', params: (u) => ({ user_name: u }) },
      reels:   { path: 'user_reels', params: (u) => ({ user_name: u }) },
    },
  },
];

// ─── Track which API is currently "healthy" per feature ──────────────────────
// Key: feature name ('profile', 'reels', etc.)
// Value: index into API_POOL
const _apiHealthMap = new Map();

// Reset health map every 6 hours (quota might refill)
setInterval(() => {
  console.log('[InstagramAPI] Resetting API health map (periodic refresh)');
  _apiHealthMap.clear();
}, 6 * 60 * 60 * 1000);

// ─── Core Request Helper ──────────────────────────────────────────────────────
async function apiGet(host, endpoint, params) {
  try {
    const r = await axios.get(`https://${host}/${endpoint}`, {
      params,
      headers: {
        'x-rapidapi-key':  config.RAPIDAPI_KEY,
        'x-rapidapi-host': host,
      },
      timeout: 20000,
    });
    return { success: true, data: r.data };
  } catch (err) {
    return handleApiError(err, `${host}/${endpoint}`);
  }
}

/**
 * Try each API in the pool until one succeeds.
 * Records which API worked to avoid retrying failed ones.
 *
 * @param {string} feature - name of the feature (e.g. 'profile', 'reels')
 * @param {string} username - Instagram username
 * @param {string|null} userId - numeric user ID (if already resolved)
 * @param {any[]} extraArgs - additional args (e.g. cursor for followers)
 */
async function withFallback(feature, username, userId = null, ...extraArgs) {
  // Start from the last known healthy API for this feature
  const startIdx = _apiHealthMap.get(feature) || 0;

  for (let i = startIdx; i < API_POOL.length; i++) {
    const api = API_POOL[i];
    const epDef = api.endpoints[feature];

    if (!epDef) continue; // This API doesn't support this feature

    // Resolve user ID if needed
    let effectiveId = userId;
    if (epDef.needsId && !effectiveId) {
      effectiveId = await resolveUserIdFromPool(username, i);
      if (!effectiveId) continue; // Can't resolve ID from this API
    }

    const params = epDef.needsId
      ? epDef.params(effectiveId, ...extraArgs)
      : epDef.params(username, ...extraArgs);

    const result = await apiGet(api.host, epDef.path, params);

    if (result.success) {
      if (i !== startIdx) {
        console.log(`[InstagramAPI] ✅ ${feature} succeeded via ${api.name} (API #${i})`);
        _apiHealthMap.set(feature, i); // Remember this API works
      }
      return { ...result, _apiIndex: i, _apiName: api.name };
    }

    // 429 or 403 = quota issue, try next API
    if (result.code === 429 || result.code === 403 || result.code === 401) {
      console.warn(`[InstagramAPI] ⚠️ ${feature} via ${api.name} rate-limited (code ${result.code}), trying next API...`);
      continue;
    }

    // 404 = profile not found, no point trying other APIs
    if (result.code === 404) {
      return result;
    }

    // Other errors: try next API as well
    continue;
  }

  return { success: false, error: 'All Instagram APIs are currently unavailable. Please try again later.', code: 503 };
}

// ─── User ID cache ────────────────────────────────────────────────────────────
const _userIdCache = new Map();

async function resolveUserId(username) {
  if (_userIdCache.has(username)) return _userIdCache.get(username);

  // Try each API pool entry that supports profile lookup
  for (let i = 0; i < API_POOL.length; i++) {
    const uid = await resolveUserIdFromPool(username, i);
    if (uid) return uid;
  }
  return null;
}

async function resolveUserIdFromPool(username, apiIdx) {
  if (_userIdCache.has(username)) return _userIdCache.get(username);

  const api = API_POOL[apiIdx];
  const epDef = api.endpoints.profile;
  if (!epDef) return null;

  const params = epDef.params(username);
  const r = await apiGet(api.host, epDef.path, params);

  if (!r.success) return null;

  // Extract numeric user ID from various response shapes
  const d = r.data;
  const uid =
    d?.pk ||
    d?.user_data?.pk || d?.user_data?.id ||
    d?.User?.pk || d?.User?.id ||
    d?.user?.pk  || d?.user?.id  ||
    d?.data?.user?.pk ||
    d?.id ||
    null;

  if (uid) {
    _userIdCache.set(username, String(uid));
    return String(uid);
  }
  return null;
}

// ─── Public API Functions ─────────────────────────────────────────────────────

/**
 * Get profile info. Response is normalised to { user_data: {...} } shape.
 */
async function getProfile(username) {
  const result = await withFallback('profile', username);
  if (!result.success) return result;

  // Normalise all possible shapes to { user_data: {...} }
  const d = result.data;
  const userData =
    d?.user_data ?? d?.User ?? d?.user ?? d?.data?.user ?? d?.data ?? d ?? {};

  return { success: true, data: { user_data: userData, _source: result._apiName } };
}

async function getPosts(username) {
  return getProfile(username); // Posts are included in profile data
}

/**
 * Get reels. Response normalised by the route handler.
 */
async function getReels(username) {
  const userId = await resolveUserId(username);
  return withFallback('reels', username, userId);
}

function shortcodeToMediaId(shortcode) {
  if (!shortcode) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = BigInt(0);
  for (let i = 0; i < shortcode.length; i++) {
    const char = shortcode[i];
    const val = alphabet.indexOf(char);
    if (val === -1) return null;
    id = id * BigInt(64) + BigInt(val);
  }
  return id.toString();
}

async function getMediaByUrl(url) {
  // Extract shortcode from URL (works for /reel/CODE/, /p/CODE/, /tv/CODE/)
  const shortcodeMatch = url.match(/(?:\/reel\/|\/p\/|\/tv\/)([A-Za-z0-9_-]+)/);
  const shortcode = shortcodeMatch ? shortcodeMatch[1] : null;

  // Method 1: Try FastReliable API (API_POOL[0])
  if (shortcode) {
    const api0 = API_POOL[0];
    const mediaId = shortcodeToMediaId(shortcode);
    
    // FastReliable /media endpoint requires numeric id (int value)
    if (mediaId) {
      const r0 = await apiGet(api0.host, 'media', { id: mediaId });
      if (r0.success && r0.data) {
        console.log('[InstagramAPI] getMediaByUrl ✅ via FastReliable media endpoint');
        return r0;
      }
    }
    // Try "post_info" endpoint as second attempt (accepts shortcode)
    const r0b = await apiGet(api0.host, 'post_info', { shortcode });
    if (r0b.success && r0b.data) {
      console.log('[InstagramAPI] getMediaByUrl ✅ via FastReliable post_info endpoint');
      return r0b;
    }
  }

  // Method 2: Try StableAPI (API_POOL[1]) — only if it's not quota-exhausted
  const api1 = API_POOL[1];
  const type = url.includes('/reel/') ? 'reel' : 'post';
  const r1 = await apiGet(api1.host, 'get_media_data.php', { reel_post_code_or_url: url, type });
  if (r1.success && r1.data) {
    console.log('[InstagramAPI] getMediaByUrl ✅ via StableAPI');
    return r1;
  }

  // Method 3: Instagram28 API fallback
  if (shortcode) {
    const api2 = API_POOL[2];
    const r2 = await apiGet(api2.host, 'media_info_by_shortcode', { shortcode });
    if (r2.success && r2.data) {
      console.log('[InstagramAPI] getMediaByUrl ✅ via Instagram28');
      return r2;
    }
  }

  return { success: false, error: 'Could not fetch media. Account may be private or URL invalid.', code: 404 };
}

async function getMediaByCode(mediaCode) {
  const api = API_POOL[1];
  return apiGet(api.host, 'get_media_data_v2.php', { media_code: mediaCode });
}

async function getReelTitle(url, type = 'reel') {
  const api = API_POOL[1];
  return apiGet(api.host, 'get_reel_title.php', { reel_post_code_or_url: url, type });
}

async function getStories(username) {
  // Use the subscribed public data source only. Visitor logins and server browser
  // sessions must never be used to publish private or Close Friends content.
  const {blocked, validHandle, validId} = require('./storyCatalog');
  const fail = reason => ({success:false, reason});
  if (!validHandle(username)) return fail('missing');
  if (!config.RAPIDAPI_KEY || /^your_/i.test(config.RAPIDAPI_KEY)) return fail('unconfigured');
  const api = API_POOL.find(entry => entry.endpoints.stories);
  const read = async (feature, value) => {
    const endpoint = api.endpoints[feature];
    const response = await axios.get(`https://${api.host}/${endpoint.path}`, {
      params:endpoint.params(value), maxRedirects:0, timeout:7500, maxContentLength:5*1024*1024,
      headers:{'x-rapidapi-key':config.RAPIDAPI_KEY, 'x-rapidapi-host':api.host},
      responseType:'text',
    });
    // Instagram IDs exceed Number.MAX_SAFE_INTEGER. Keep their original digits.
    return typeof response.data === 'string' ?
      JSON.parse(response.data.replace(/("(?:id|pk|media_id|user_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,'$1"$2"')) : response.data;
  };
  try {
    const info = await read('profile',username);
    const profile = info?.user_data || info?.User || info?.user || info?.data?.user || info?.data || info;
    const reason = blocked(info) || blocked(profile);
    if (reason) return fail(reason);
    const userId = String(profile?.pk || profile?.id || profile?.user_id || '');
    if (!validId(userId) || profile.username?.toLowerCase() !== username.toLowerCase() ||
        ![false,0,'0','false'].includes(profile.is_private ?? profile.isPrivate)) return fail('unavailable');
    return {success:true, data:await read('stories',userId)};
  } catch (error) {
    const status = error.response?.status;
    if (status === 404) return fail('missing');
    if (status === 429) return fail('busy');
    if (status === 401 || status === 403) return fail('unconfigured');
    return fail('unavailable');
  }
}

async function getHighlights(username) {
  const userId = await resolveUserId(username);
  if (!userId) {
    return { success: false, error: 'Could not resolve user ID for this username.', code: 404 };
  }
  return withFallback('highlights', username, userId);
}

async function getHighlightItems(highlightId) {
  const api = API_POOL[0]; // FastReliable
  return apiGet(api.host, 'highlight_stories', { highlight_id: highlightId });
}

async function getFollowers(username, cursor = null) {
  const userId = await resolveUserId(username);
  if (!userId) {
    return { success: false, error: 'Could not resolve user ID for this username.', code: 404 };
  }
  return withFallback('followers', username, userId, cursor);
}

async function getFollowing(username, cursor = null) {
  const userId = await resolveUserId(username);
  if (!userId) {
    return { success: false, error: 'Could not resolve user ID for this username.', code: 404 };
  }
  return withFallback('following', username, userId, cursor);
}

async function getFeed(username) {
  const userId = await resolveUserId(username);
  if (!userId) {
    return { success: false, error: 'Could not resolve user ID for this username.', code: 404 };
  }
  return withFallback('feed', username, userId);
}

// ─── Error Handler ─────────────────────────────────────────────────────────────
function handleApiError(error, method) {
  const status  = error.response?.status;
  const message = error.response?.data?.message || error.response?.data?.error || error.message;

  if (status !== 404) { // Don't log 404s as errors
    console.error(`[InstagramAPI] ❌ ${method} failed:`, { status, message: message?.slice(0, 120) });
  }

  if (status === 404) return { success: false, error: 'Profile not found or account is private', code: 404 };
  if (status === 429) return { success: false, error: 'Rate limit exceeded. Please wait a moment.', code: 429 };
  if (status === 403) return { success: false, error: 'API quota exceeded.', code: 403 };
  if (status === 401) return { success: false, error: 'Invalid API key.', code: 401 };
  if (error.code === 'ECONNABORTED') return { success: false, error: 'Request timed out.', code: 408 };

  return { success: false, error: 'Failed to fetch Instagram data. Please try again.', code: 500 };
}

module.exports = {
  getProfile,
  getPosts,
  getFeed,
  getReels,
  getMediaByUrl,
  getMediaByCode,
  getReelTitle,
  getStories,
  getHighlights,
  getHighlightItems,
  getFollowers,
  getFollowing,
  resolveUserId,
};
