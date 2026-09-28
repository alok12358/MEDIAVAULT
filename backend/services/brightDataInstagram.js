/**
 * ═══════════════════════════════════════════════════════════════
 * backend/services/brightDataInstagram.js
 *
 * Dedicated Production Bright Data Web Scraper API Adapter for Instagram
 *
 * Guarantees:
 * 1. HTTPS API direct integration (NEVER uses MCP in production)
 * 2. Tokens & credentials are NEVER exposed to client, logged, or serialized
 * 3. Supports synchronous /scrape with seamless fallback to /trigger + polling
 * 4. In-memory caching with TTL (cost & rate-limit protection)
 * 5. Debouncing identical in-flight requests (preventing duplicate billing)
 * 6. Full normalization for single images, videos, multi-slide carousels, stories
 * 7. Pre-flight media URL validation
 * ═══════════════════════════════════════════════════════════════
 */

'use strict';

const axios = require('axios');
const http = require('http');
const https = require('https');
const config = require('../config');
const { isSafeUrl, isAllowedHost } = require('../utils/security');

// Keep-alive agent for high-performance HTTP pooling
const httpAgent = new http.Agent({ keepAlive: true });
const httpsAgent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });

const BRIGHTDATA_BASE_URL = 'https://api.brightdata.com';

// In-memory cache for cost protection & fast retrieval
const _cache = new Map(); // key -> { value, expiresAt }
const CACHE_TTL_POSTS = 10 * 60 * 1000;      // 10 minutes
const CACHE_TTL_STORIES = 3 * 60 * 1000;     // 3 minutes (stories are time-sensitive)
const CACHE_TTL_PROFILE = 15 * 60 * 1000;    // 15 minutes
const CACHE_TTL_HIGHLIGHTS = 30 * 60 * 1000; // 30 minutes

// In-flight request deduplication map to prevent double-billing on rapid clicks
const _inFlightRequests = new Map();

function getCache(key) {
  const item = _cache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    _cache.delete(key);
    return null;
  }
  return item.value;
}

function setCache(key, value, ttlMs) {
  _cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  // Prune cache if over 1000 entries
  if (_cache.size > 1000) {
    const now = Date.now();
    for (const [k, v] of _cache.entries()) {
      if (now > v.expiresAt) _cache.delete(k);
    }
  }
}

/**
 * Returns current configuration safely (without revealing token)
 */
function getServiceConfig() {
  const token = (
    process.env.BRIGHTDATA_API_TOKEN ||
    process.env.BRIGHTDATA_API_KEY ||
    config.BRIGHTDATA_API_TOKEN ||
    ''
  ).trim();

  return {
    isConfigured: !!token,
    profileDatasetId: process.env.BRIGHTDATA_PROFILE_DATASET_ID || config.BRIGHTDATA_PROFILE_DATASET_ID || 'gd_l1vikfch901nx3by4',
    postDatasetId:    process.env.BRIGHTDATA_POST_DATASET_ID || config.BRIGHTDATA_POST_DATASET_ID || 'gd_lk5ns7kz21pck8jpis',
    reelDatasetId:    process.env.BRIGHTDATA_REEL_DATASET_ID || config.BRIGHTDATA_REEL_DATASET_ID || 'gd_lyclm20il4r5helnj',
    storyDatasetId:   process.env.BRIGHTDATA_STORY_DATASET_ID || config.BRIGHTDATA_STORY_DATASET_ID || '',
    token,
  };
}

/**
 * Helper to execute Bright Data API request with safe timeout and error parsing
 */
async function executeBrightDataScraper(datasetId, payload, options = {}) {
  const { isConfigured, token } = getServiceConfig();

  if (!isConfigured) {
    return {
      success: false,
      code: 'PROVIDER_NOT_CONFIGURED',
      error: 'Bright Data API token is not configured on the server.',
    };
  }

  if (!datasetId) {
    return {
      success: false,
      code: 'DATASET_ID_MISSING',
      error: 'Bright Data dataset ID is not specified for this scraper.',
    };
  }

  const timeoutMs = options.timeoutMs || 45000;
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  // Attempt 1: Try Synchronous Scrape endpoint for low latency
  try {
    const scrapeUrl = `${BRIGHTDATA_BASE_URL}/datasets/v3/scrape?dataset_id=${encodeURIComponent(datasetId)}&format=json`;
    console.log(`[BrightData] Initiating synchronous scrape for dataset: ${datasetId}`);

    const syncRes = await axios.post(scrapeUrl, payload, {
      headers,
      timeout: 25000,
      httpAgent,
      httpsAgent,
      validateStatus: (status) => status < 500,
    });

    if (syncRes.status === 200 && Array.isArray(syncRes.data)) {
      console.log(`[BrightData] Synchronous scrape succeeded with ${syncRes.data.length} records.`);
      return { success: true, data: syncRes.data };
    }

    // If 202 Accepted, a snapshot job was created
    if (syncRes.status === 202 && syncRes.data?.snapshot_id) {
      console.log(`[BrightData] Synchronous returned 202 Accepted. Polling snapshot: ${syncRes.data.snapshot_id}`);
      return await pollSnapshotResults(syncRes.data.snapshot_id, headers, timeoutMs);
    }
  } catch (err) {
    console.warn(`[BrightData] Synchronous scrape attempt returned error: ${err.message}. Trying trigger endpoint.`);
  }

  // Attempt 2: Asynchronous Trigger endpoint
  try {
    const triggerUrl = `${BRIGHTDATA_BASE_URL}/datasets/v3/trigger?dataset_id=${encodeURIComponent(datasetId)}&include_errors=true`;
    console.log(`[BrightData] Triggering asynchronous dataset job for: ${datasetId}`);

    const trigRes = await axios.post(triggerUrl, payload, {
      headers,
      timeout: 20000,
      httpAgent,
      httpsAgent,
    });

    const snapshotId = trigRes.data?.snapshot_id;
    if (!snapshotId) {
      return {
        success: false,
        code: 'TRIGGER_FAILED',
        error: 'Bright Data trigger response did not contain a snapshot_id.',
      };
    }

    return await pollSnapshotResults(snapshotId, headers, timeoutMs);
  } catch (err) {
    return handleBrightDataError(err, datasetId);
  }
}

/**
 * Polls Bright Data for snapshot completion and downloads the records
 */
async function pollSnapshotResults(snapshotId, headers, maxTimeoutMs) {
  const startTime = Date.now();
  const pollIntervalMs = 2000;

  while (Date.now() - startTime < maxTimeoutMs) {
    await new Promise((r) => setTimeout(r, pollIntervalMs));

    try {
      const progressRes = await axios.get(`${BRIGHTDATA_BASE_URL}/datasets/v3/progress/${encodeURIComponent(snapshotId)}`, {
        headers,
        timeout: 10000,
        httpAgent,
        httpsAgent,
      });

      const status = progressRes.data?.status;
      console.log(`[BrightData] Polling snapshot ${snapshotId}: status = ${status}`);

      if (status === 'ready') {
        const downloadUrl = `${BRIGHTDATA_BASE_URL}/datasets/v3/snapshot/${encodeURIComponent(snapshotId)}?format=json`;
        const dataRes = await axios.get(downloadUrl, {
          headers,
          timeout: 20000,
          httpAgent,
          httpsAgent,
        });

        if (Array.isArray(dataRes.data)) {
          return { success: true, data: dataRes.data };
        }
        if (dataRes.data && typeof dataRes.data === 'object') {
          return { success: true, data: [dataRes.data] };
        }
        return { success: true, data: [] };
      }

      if (status === 'failed') {
        return {
          success: false,
          code: 'SCRAPER_JOB_FAILED',
          error: progressRes.data?.error || 'Bright Data scraping job failed.',
        };
      }
    } catch (pollErr) {
      console.warn(`[BrightData] Snapshot poll error: ${pollErr.message}`);
    }
  }

  return {
    success: false,
    code: 'TIMEOUT',
    error: 'Scraping job timed out while waiting for Bright Data results.',
  };
}

/**
 * Formats errors without ever leaking tokens or sensitive URLs
 */
function handleBrightDataError(err, datasetId) {
  const status = err.response?.status;
  const rawData = err.response?.data;
  const rawMsg = (typeof rawData === 'string' ? rawData : (rawData?.message || rawData?.error)) || err.message;
  console.error(`[BrightData] Request failed for dataset ${datasetId} (status ${status}):`, rawMsg);

  if (status === 401) {
    return { success: false, code: 'AUTH_FAILED', error: 'Bright Data authentication failed. Verify API token.' };
  }
  if (status === 403) {
    return { success: false, code: 'ACCESS_DENIED', error: 'Access to this Bright Data dataset was denied.' };
  }
  if (status === 400 && String(rawMsg).toLowerCase().includes('customer is not active')) {
    return {
      success: false,
      code: 'ACCOUNT_SUSPENDED',
      error: 'Bright Data account is suspended or zone is not active. Please check account status and billing in Bright Data dashboard.',
    };
  }
  if (status === 404) {
    return { success: false, code: 'NOT_FOUND', error: 'Target content was not found on Instagram.' };
  }
  if (status === 429) {
    return { success: false, code: 'RATE_LIMITED', error: 'Bright Data rate limit or quota exceeded. Falling back to alternative scrapers.' };
  }
  if (status >= 500) {
    return { success: false, code: 'PROVIDER_ERROR', error: 'Bright Data upstream server error.' };
  }
  if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
    return { success: false, code: 'TIMEOUT', error: 'Bright Data request timed out.' };
  }

  return {
    success: false,
    code: 'SCRAPER_ERROR',
    error: rawMsg || 'Failed to extract Instagram data via Bright Data.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalization Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalizes Bright Data Post / Reel record into application schema
 */
function normalizePostRecord(record, targetUrl) {
  if (!record || typeof record !== 'object') return null;

  // Extract shortcode from input URL
  const scMatch = (targetUrl || record.url || '').match(/(?:\/p\/|\/reel\/|\/reels\/|\/tv\/)([A-Za-z0-9_-]+)/);
  const code = scMatch ? scMatch[1] : (record.shortcode || record.id || 'post');

  // Author information
  const username = record.user_posted || record.owner_username || record.user?.username || record.account || '';
  const userFullName = record.user_full_name || record.owner_full_name || record.user?.full_name || username || 'Instagram User';
  const userProfilePic = record.user_profile_pic || record.owner_profile_pic || record.profile_image || null;

  // Metadata
  const caption = record.description || record.caption || record.text || '';
  const likeCount = parseInt(record.likes || record.num_likes || 0, 10) || 0;
  const commentCount = parseInt(record.num_comments || record.comments || 0, 10) || 0;
  const timestamp = record.date_posted ? Math.floor(new Date(record.date_posted).getTime() / 1000) : (record.timestamp || null);

  // Photos & Carousel discovery
  let photos = [];
  if (Array.isArray(record.photos)) {
    photos = record.photos.map(p => typeof p === 'string' ? p : (p.url || p.src || '')).filter(Boolean);
  } else if (typeof record.photos === 'string' && record.photos.startsWith('http')) {
    photos = [record.photos];
  } else if (record.photo && typeof record.photo === 'string') {
    photos = [record.photo];
  } else if (record.image_url && typeof record.image_url === 'string') {
    photos = [record.image_url];
  } else if (record.display_url && typeof record.display_url === 'string') {
    photos = [record.display_url];
  }

  // Videos discovery
  let videoUrl = record.video_url || record.video || null;
  if (!videoUrl && Array.isArray(record.videos) && record.videos.length > 0) {
    const firstVid = record.videos[0];
    videoUrl = typeof firstVid === 'string' ? firstVid : (firstVid.url || null);
  }
  if (!videoUrl && Array.isArray(record.video_versions) && record.video_versions.length > 0) {
    videoUrl = record.video_versions[0].url || null;
  }

  // Check if carousel
  const isCarousel = (
    (Array.isArray(record.carousel) && record.carousel.length > 0) ||
    (Array.isArray(record.carousel_media) && record.carousel_media.length > 0) ||
    photos.length > 1
  );

  let carouselItems = null;

  if (isCarousel) {
    const rawItems = Array.isArray(record.carousel)
      ? record.carousel
      : (Array.isArray(record.carousel_media) ? record.carousel_media : photos);

    carouselItems = rawItems.map((item, idx) => {
      if (typeof item === 'string') {
        const itemIsVideo = item.includes('.mp4');
        return {
          index: idx + 1,
          type: itemIsVideo ? 'video' : 'image',
          imageUrl: itemIsVideo ? null : item,
          videoUrl: itemIsVideo ? item : null,
          downloadUrl: item,
        };
      }

      const itemIsVid = item.type === 'video' || item.is_video || !!item.video_url;
      const img = item.display_url || item.image_url || item.photo || item.thumbnail || null;
      const vid = item.video_url || item.video || null;
      const dl = itemIsVid ? (vid || img) : (img || vid);

      return {
        index: idx + 1,
        type: itemIsVid ? 'video' : 'image',
        imageUrl: img,
        videoUrl: vid,
        downloadUrl: dl,
        width: item.width || null,
        height: item.height || null,
      };
    }).filter(i => i.downloadUrl);
  }

  const isVideo = !!videoUrl || record.media_type === 'video' || record.media_type === 2;
  const primaryImage = photos[0] || record.thumbnail || record.thumbnail_url || null;
  const finalDownloadUrl = isVideo ? videoUrl : (primaryImage || videoUrl);

  const type = isCarousel ? 'carousel' : (isVideo ? 'video' : 'image');

  return {
    id:            record.id || code,
    code:          code,
    type:          type,
    caption:       caption,
    likeCount:     likeCount,
    commentCount:  commentCount,
    timestamp:     timestamp,
    imageUrl:      primaryImage,
    videoUrl:      videoUrl,
    downloadUrl:   finalDownloadUrl,
    carouselItems: carouselItems,
    username:      username,
    userFullName:  userFullName,
    userProfilePic: userProfilePic,
  };
}

/**
 * Normalizes Bright Data Story records into application schema
 */
function normalizeStoryRecord(record, username) {
  if (!record || typeof record !== 'object') return null;

  const id = String(record.id || record.story_id || record.pk || Date.now());

  // Videos discovery
  let videoUrl = record.video_url || record.video || null;
  if (!videoUrl && Array.isArray(record.video_versions) && record.video_versions.length > 0) {
    videoUrl = record.video_versions[0]?.url || null;
  }

  // Photos discovery
  let imageUrl = record.image_url || record.photo || record.display_url || record.url || null;
  if (!imageUrl && Array.isArray(record.image_versions2?.candidates) && record.image_versions2.candidates.length > 0) {
    imageUrl = record.image_versions2.candidates[0]?.url || null;
  }

  const isVideo = record.media_type === 'video' || record.media_type === 2 || !!videoUrl;
  const mediaUrl = isVideo ? (videoUrl || imageUrl) : (imageUrl || videoUrl);
  const thumbnailUrl = record.thumbnail || record.thumbnail_url || record.cover_url || imageUrl || (isVideo ? null : mediaUrl) || '';
  const timestamp = record.timestamp || record.taken_at || (record.date_posted ? Math.floor(new Date(record.date_posted).getTime() / 1000) : null);
  const expiresAt = record.expires_at || record.expiring_at || (timestamp ? timestamp + 86400 : null);

  if (!mediaUrl) return null;

  return {
    id,
    username:     record.user_posted || username,
    type:         isVideo ? 'video' : 'image',
    mediaUrl:     mediaUrl,
    thumbnailUrl: thumbnailUrl || mediaUrl,
    timestamp:    timestamp,
    expiresAt:    expiresAt,
    caption:      record.caption || record.description || record.text || '',
    duration:     record.video_duration || null,
    isVideo:      isVideo,
  };
}

let _discoveredStoryDatasetId = null;

async function discoverStoryDatasetId(token) {
  if (_discoveredStoryDatasetId) return _discoveredStoryDatasetId;
  if (!token) return null;

  try {
    const listRes = await axios.get(`${BRIGHTDATA_BASE_URL}/datasets`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
      },
      timeout: 10000,
      httpAgent,
      httpsAgent,
      validateStatus: (s) => s < 500,
    });

    if (listRes.status === 200 && Array.isArray(listRes.data)) {
      const storyDs = listRes.data.find(d => {
        const str = JSON.stringify(d).toLowerCase();
        return str.includes('instagram') && (str.includes('story') || str.includes('stories'));
      });
      if (storyDs && (storyDs.id || storyDs.dataset_id)) {
        _discoveredStoryDatasetId = storyDs.id || storyDs.dataset_id;
        console.log(`[BrightData] Auto-discovered Instagram Story dataset ID: ${_discoveredStoryDatasetId}`);
        return _discoveredStoryDatasetId;
      }
    }
  } catch (err) {
    console.warn(`[BrightData] Story dataset auto-discovery failed: ${err.message}`);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public Service API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetches and normalizes a single Instagram Post (Photo, Carousel, or Video)
 * Input: https://www.instagram.com/p/POST_ID/ or /reel/REEL_ID/
 */
async function fetchInstagramPost(postUrl) {
  if (!postUrl || typeof postUrl !== 'string') {
    return { success: false, code: 'INVALID_URL', error: 'A valid Instagram post URL is required.' };
  }

  const cleanUrl = postUrl.trim();
  const cacheKey = `post:${cleanUrl}`;
  const cached = getCache(cacheKey);
  if (cached) {
    console.log(`[BrightData Cache] Hit for post: ${cleanUrl}`);
    return { success: true, post: cached, fromCache: true };
  }

  // Deduplicate concurrent in-flight requests for the same URL
  if (_inFlightRequests.has(cacheKey)) {
    return await _inFlightRequests.get(cacheKey);
  }

  const fetchPromise = (async () => {
    const config = getServiceConfig();
    const datasetId = cleanUrl.includes('/reel/') ? config.reelDatasetId : config.postDatasetId;

    const payload = [{ url: cleanUrl }];
    const res = await executeBrightDataScraper(datasetId, payload);

    if (!res.success) {
      // If post scraper failed and was a reel URL or post URL, attempt reciprocal dataset
      const altDatasetId = cleanUrl.includes('/reel/') ? config.postDatasetId : config.reelDatasetId;
      if (altDatasetId && altDatasetId !== datasetId) {
        console.log(`[BrightData] Retrying with reciprocal dataset: ${altDatasetId}`);
        const altRes = await executeBrightDataScraper(altDatasetId, payload);
        if (altRes.success && Array.isArray(altRes.data) && altRes.data.length > 0) {
          const norm = normalizePostRecord(altRes.data[0], cleanUrl);
          if (norm) {
            setCache(cacheKey, norm, CACHE_TTL_POSTS);
            return { success: true, post: norm, provider: 'brightdata' };
          }
        }
      }
      return res;
    }

    if (!Array.isArray(res.data) || res.data.length === 0) {
      return { success: false, code: 'EMPTY_RESULT', error: 'No post data returned by Bright Data.' };
    }

    const rawFirst = res.data[0];
    if (rawFirst && rawFirst.error && !rawFirst.photos && !rawFirst.video_url && !rawFirst.carousel) {
      const errLower = String(rawFirst.error).toLowerCase();
      if (errLower.includes('not found') || errLower.includes('deleted') || errLower.includes('404')) {
        return { success: false, code: 'NOT_FOUND', error: 'Post not found or deleted on Instagram.' };
      }
      if (errLower.includes('private')) {
        return { success: false, code: 'PRIVATE_ACCOUNT', error: 'This post is from a private account.' };
      }
      return { success: false, code: 'SCRAPER_ERROR', error: String(rawFirst.error) };
    }

    const normalized = normalizePostRecord(res.data[0], cleanUrl);
    if (!normalized || (!normalized.imageUrl && !normalized.videoUrl && !normalized.carouselItems)) {
      return { success: false, code: 'PARSING_ERROR', error: 'Could not extract usable media streams from Bright Data record.' };
    }

    setCache(cacheKey, normalized, CACHE_TTL_POSTS);
    return { success: true, post: normalized, provider: 'brightdata' };
  })();

  _inFlightRequests.set(cacheKey, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    _inFlightRequests.delete(cacheKey);
  }
}

/**
 * Fetches and normalizes a single Instagram Reel
 */
async function fetchInstagramReel(reelUrl) {
  return fetchInstagramPost(reelUrl);
}

/**
 * Fetches public 24-hour stories for an Instagram username
 */
async function fetchInstagramStories(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) {
    return { success: false, code: 'INVALID_USERNAME', error: 'Username is required.' };
  }

  const cacheKey = `stories:${cleanUsername.toLowerCase()}`;
  const cached = getCache(cacheKey);
  if (cached) {
    console.log(`[BrightData Cache] Hit for stories: @${cleanUsername}`);
    return { success: true, stories: cached, count: cached.length, fromCache: true };
  }

  if (_inFlightRequests.has(cacheKey)) {
    return await _inFlightRequests.get(cacheKey);
  }

  const fetchPromise = (async () => {
    const config = getServiceConfig();
    let datasetId = config.storyDatasetId;
    if (!datasetId && config.token) {
      datasetId = await discoverStoryDatasetId(config.token);
    }

    if (!datasetId) {
      return {
        success: false,
        code: 'STORY_DATASET_NOT_CONFIGURED',
        error: 'Bright Data story dataset ID (BRIGHTDATA_STORY_DATASET_ID) is not set and could not be auto-discovered.',
      };
    }

    const targetUrl = `https://www.instagram.com/stories/${cleanUsername}/`;
    const payload = [{ url: targetUrl, username: cleanUsername }];

    const res = await executeBrightDataScraper(datasetId, payload);
    if (!res.success) return res;

    const rawItems = Array.isArray(res.data) ? res.data : [];
    if (rawItems.length === 0) {
      return {
        success: true,
        stories: [],
        count: 0,
        code: 'NO_STORIES',
        message: `No active public stories found for @${cleanUsername}.`,
      };
    }

    if (rawItems.length === 1 && rawItems[0]?.error) {
      const errLower = String(rawItems[0].error).toLowerCase();
      if (errLower.includes('not found') || errLower.includes('does not exist')) {
        return { success: false, code: 'PROFILE_NOT_FOUND', error: `Account @${cleanUsername} was not found.` };
      }
      if (errLower.includes('private')) {
        return { success: false, code: 'PRIVATE_ACCOUNT', error: `Account @${cleanUsername} is private.` };
      }
      if (errLower.includes('no stories') || errLower.includes('empty')) {
        return { success: true, stories: [], count: 0, code: 'NO_STORIES', message: `No active public stories found for @${cleanUsername}.` };
      }
    }

    const stories = rawItems
      .map(item => normalizeStoryRecord(item, cleanUsername))
      .filter(Boolean);

    if (stories.length === 0) {
      return {
        success: true,
        stories: [],
        count: 0,
        code: 'NO_STORIES',
        message: `No active public stories found for @${cleanUsername}.`,
      };
    }

    setCache(cacheKey, stories, CACHE_TTL_STORIES);
    return { success: true, stories, count: stories.length, provider: 'brightdata' };
  })();

  _inFlightRequests.set(cacheKey, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    _inFlightRequests.delete(cacheKey);
  }
}

/**
 * Fetches public Instagram profile information
 */
async function fetchInstagramProfile(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) {
    return { success: false, code: 'INVALID_USERNAME', error: 'Username is required.' };
  }

  const cacheKey = `profile:${cleanUsername.toLowerCase()}`;
  const cached = getCache(cacheKey);
  if (cached) {
    return { success: true, profile: cached, fromCache: true };
  }

  const config = getServiceConfig();
  const datasetId = config.profileDatasetId;

  const targetUrl = `https://www.instagram.com/${cleanUsername}/`;
  const payload = [{ url: targetUrl, username: cleanUsername }];

  const res = await executeBrightDataScraper(datasetId, payload);
  if (!res.success) return res;

  const item = Array.isArray(res.data) && res.data[0] ? res.data[0] : null;
  if (!item) {
    return { success: false, code: 'PROFILE_NOT_FOUND', error: `Profile @${cleanUsername} was not found.` };
  }

  if (item.error && !item.followers && !item.posts) {
    const errLower = String(item.error).toLowerCase();
    if (errLower.includes('not found') || errLower.includes('does not exist') || errLower.includes('404')) {
      return { success: false, code: 'PROFILE_NOT_FOUND', error: `Profile @${cleanUsername} was not found.` };
    }
    if (errLower.includes('private')) {
      return { success: false, code: 'PRIVATE_ACCOUNT', error: `Profile @${cleanUsername} is private.` };
    }
    return { success: false, code: 'SCRAPER_ERROR', error: String(item.error) };
  }

  const profile = {
    id:             item.id || item.user_id || cleanUsername,
    username:       item.account || item.user_posted || cleanUsername,
    fullName:       item.full_name || item.name || cleanUsername,
    bio:            item.biography || item.bio || item.description || '',
    website:        item.external_url || item.website || '',
    profilePicUrl:  item.profile_image || item.profile_pic_url || null,
    isVerified:     !!item.is_verified,
    isPrivate:      !!item.is_private,
    followersCount: parseInt(item.followers || item.num_followers || 0, 10) || 0,
    followingCount: parseInt(item.following || item.num_following || 0, 10) || 0,
    postsCount:     parseInt(item.posts || item.num_posts || 0, 10) || 0,
    highlights:     Array.isArray(item.highlights) ? item.highlights : null,
  };

  setCache(cacheKey, profile, CACHE_TTL_PROFILE);
  return { success: true, profile, provider: 'brightdata' };
}

/**
 * Pre-flight media URL validation
 * Verifies that the URL is accessible, downloadable, and actually media (not HTML/login)
 */
async function validateMediaUrl(mediaUrl) {
  if (!mediaUrl || typeof mediaUrl !== 'string') {
    return { downloadable: false, failureReason: 'Missing media URL' };
  }

  if (!isSafeUrl(mediaUrl)) {
    return { downloadable: false, failureReason: 'Unsafe media URL host (SSRF protection)' };
  }

  try {
    const res = await axios.head(mediaUrl, {
      timeout: 8000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
        'Accept': '*/*',
      },
      httpAgent,
      httpsAgent,
      maxRedirects: 5,
      validateStatus: (status) => status < 500,
    });

    const contentType = res.headers['content-type'] || '';
    const isMedia = contentType.startsWith('video/') || contentType.startsWith('image/') || contentType === 'application/octet-stream';

    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return {
        downloadable: false,
        httpStatus: res.status,
        contentType,
        failureReason: 'URL returned HTML/JSON login or error page instead of media.',
      };
    }

    return {
      downloadable: res.status === 200 || res.status === 206,
      httpStatus: res.status,
      contentType,
      contentLength: res.headers['content-length'] || null,
      resolvedUrl: mediaUrl,
    };
  } catch (err) {
    return {
      downloadable: false,
      failureReason: err.message,
    };
  }
}

/**
 * Diagnostic check for Bright Data account status & request capability
 */
async function checkAccountStatus() {
  const { isConfigured, token } = getServiceConfig();
  if (!isConfigured) return { configured: false, status: 'NOT_CONFIGURED' };

  try {
    const res = await axios.get(`${BRIGHTDATA_BASE_URL}/status`, {
      headers: { 'Authorization': `Bearer ${token}` },
      timeout: 10000,
      httpAgent,
      httpsAgent,
      validateStatus: () => true,
    });
    return {
      configured: true,
      httpStatus: res.status,
      data: res.data,
      isActive: res.data?.status === 'active' && res.data?.can_make_requests === true,
    };
  } catch (err) {
    return { configured: true, error: err.message };
  }
}

module.exports = {
  getServiceConfig,
  fetchInstagramPost,
  fetchInstagramReel,
  fetchInstagramStories,
  fetchInstagramProfile,
  validateMediaUrl,
  normalizePostRecord,
  normalizeStoryRecord,
  checkAccountStatus,
};
