const { spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');
const { getYtDlpPathSync, getFfmpegPath, ensureYtDlpReady, BIN_DIR } = require('../utils/binManager');
const { isSafeUrl } = require('../utils/security');
const axios = require('axios');

let ytdlCore = null;
try {
  ytdlCore = require('@distube/ytdl-core');
} catch (_) {}

const TEMP_DIR = path.join(__dirname, '..', 'temp_downloads');
const YT_CACHE_DIR = path.join(TEMP_DIR, '.yt_cache');
if (!fs.existsSync(YT_CACHE_DIR)) {
  try { fs.mkdirSync(YT_CACHE_DIR, { recursive: true }); } catch (_) {}
}

let NodeCache = null;
try {
  NodeCache = require('node-cache');
} catch (_) {}
const ytInfoCache = NodeCache ? new NodeCache({ stdTTL: 900, checkperiod: 120 }) : null;
const ytStreamCache = require('./youtubeStreamCache');
const rangeStreamer = require('../utils/rangeStreamer');

function resolveCookiesFile() {
  const cookieDir = path.join(process.platform === 'win32' ? TEMP_DIR : '/tmp', 'yt_cookies');
  if (!fs.existsSync(cookieDir)) {
    try { fs.mkdirSync(cookieDir, { recursive: true, mode: 0o777 }); } catch (_) {}
  }
  const tmpCookies = path.join(cookieDir, `cookies_${process.pid}.txt`);

  // Support Environment Variable (e.g. set in Azure App Service Application Settings)
  if (process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.trim().length > 50) {
    try {
      let raw = process.env.YOUTUBE_COOKIES.trim();
      if (raw.includes('\\n') && !raw.includes('\n')) {
        raw = raw.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
      }
      try { if (fs.existsSync(tmpCookies)) fs.unlinkSync(tmpCookies); } catch (_) {}
      fs.writeFileSync(tmpCookies, raw, { mode: 0o666, encoding: 'utf8' });
      try { fs.chmodSync(tmpCookies, 0o666); } catch (_) {}
      return tmpCookies;
    } catch (_) {}
  }
  if (process.env.YOUTUBE_COOKIES_BASE64) {
    try {
      const decoded = Buffer.from(process.env.YOUTUBE_COOKIES_BASE64, 'base64').toString('utf8');
      try { if (fs.existsSync(tmpCookies)) fs.unlinkSync(tmpCookies); } catch (_) {}
      fs.writeFileSync(tmpCookies, decoded, { mode: 0o666, encoding: 'utf8' });
      try { fs.chmodSync(tmpCookies, 0o666); } catch (_) {}
      return tmpCookies;
    } catch (_) {}
  }

  const candidates = [
    path.join(BIN_DIR, 'youtube_cookies.txt'),
    path.join(__dirname, '..', '..', 'frontend', 'Export.txt'),
    path.join(__dirname, '..', '..', 'frontend', 'export.txt'),
    path.join(__dirname, '..', 'youtube_cookies.txt'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).size > 50) {
        return c;
      }
    } catch (_) {}
  }
  if (fs.existsSync(tmpCookies) && fs.statSync(tmpCookies).size > 50) {
    return tmpCookies;
  }
  return null;
}

const initialCookies = resolveCookiesFile();
if (initialCookies) {
  console.log(`[YouTube Service] 🍪 Using cookies from: ${initialCookies}`);
}

function getProxyUrl() {
  const proxy = process.env.YOUTUBE_PROXY || process.env.HTTP_PROXY || process.env.HTTPS_PROXY || null;
  if (proxy) return proxy;
  // On Linux (production Lightsail server), Privoxy routes through Cloudflare WARP to bypass YouTube bot blocking
  if (process.platform === 'linux') {
    return 'http://127.0.0.1:8118';
  }
  return null;
}

function getProxyArgs() {
  const proxy = getProxyUrl();
  return proxy ? ['--proxy', proxy] : [];
}

/**
 * Parse proxy URL string into an Axios-compatible proxy configuration object
 */
function getAxiosProxyConfig(proxyUrl) {
  if (!proxyUrl) return false;
  try {
    const u = new URL(proxyUrl);
    return {
      protocol: u.protocol.replace(':', ''),
      host: u.hostname,
      port: parseInt(u.port, 10) || 80,
      ...(u.username ? { auth: { username: u.username, password: u.password } } : {}),
    };
  } catch (_) {
    return false;
  }
}

/**
 * Safely fetch HTML content using the active WARP / Privoxy proxy to bypass datacenter IP blocks
 */
async function fetchHtmlWithProxy(targetUrl, timeoutMs = 5000) {
  const proxyUrl = getProxyUrl();
  const proxyConfig = getAxiosProxyConfig(proxyUrl);
  const resp = await axios.get(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    proxy: proxyConfig,
    timeout: timeoutMs,
    responseType: 'text',
    maxRedirects: 5,
    validateStatus: (status) => status >= 200 && status < 400,
  });
  return typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data);
}

/**
 * Rotate Cloudflare WARP client IP on Linux to bypass YouTube BotGuard rate-limiting
 */
function rotateWarpIp() {
  if (process.platform === 'linux') {
    return new Promise((resolve) => {
      const { exec } = require('child_process');
      exec('warp-cli --accept-tos disconnect >/dev/null 2>&1 || true; warp-cli --accept-tos connect >/dev/null 2>&1 || true', { timeout: 3000 }, (err) => {
        if (err) {
          console.warn('[YouTube Service] ⚠️ WARP IP rotation warning:', err.message);
          return resolve(false);
        }
        console.log('[YouTube Service] 🔄 Rotated Cloudflare WARP IP to bypass bot detection');
        resolve(true);
      });
    });
  }
  return Promise.resolve(false);
}

/**
 * Return optimal JS runtime args for yt-dlp (Deno preferred for fast signature decoding)
 */
function getJsRuntimeArgs() {
  if (process.platform === 'linux') {
    if (fs.existsSync('/usr/local/bin/deno')) {
      return ['--js-runtimes', 'deno:/usr/local/bin/deno'];
    }
    if (fs.existsSync('/usr/bin/deno')) {
      return ['--js-runtimes', 'deno:/usr/bin/deno'];
    }
    return ['--js-runtimes', `node:${process.execPath}`];
  }
  return [];
}


// Ensure temp_downloads directory exists
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

console.log(`[YouTube Service] Initializing on ${process.platform}. Bin directory: ${BIN_DIR}`);

// ─── PRE-WARM: Ensure yt-dlp binary is downloaded at startup (not per-request) ─
ensureYtDlpReady()
  .then(p => console.log(`[YouTube Service] ✅ yt-dlp ready at: ${p}`))
  .catch(e => console.warn(`[YouTube Service] ⚠️ yt-dlp pre-warm failed: ${e.message} — JS fallback will be used`));

/**
 * Format bytes to readable string (MB/GB)
 */
function formatBytes(bytes) {
  if (!bytes || isNaN(bytes)) return null;
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

/**
 * Clean and sanitize video title for Windows & standard browsers
 */
function sanitizeFilename(title, fallback = 'MediaVault_Media') {
  if (!title || typeof title !== 'string') return fallback;
  const clean = title
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 80);
  return clean || fallback;
}

/**
 * Build clean MediaVault-branded filename: MediaVault_<Title>_<Quality>.<ext>
 */
function buildMediaVaultFilename(title, qualityOrFormatId, isAudio, ext) {
  let clean = (title || (isAudio ? 'Audio' : 'Video'))
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_');

  clean = clean.replace(/^mediavault_+/i, '');
  if (!clean || clean === '_') clean = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  if (clean.length > 55) clean = clean.substring(0, 55).replace(/_+$/, '');

  let qTag = '';
  if (isAudio) {
    qTag = '320kbps';
  } else {
    const qStr = String(qualityOrFormatId || '').toLowerCase();
    if (qStr.includes('2160') || qStr.includes('4k')) qTag = '4K';
    else if (qStr.includes('1440') || qStr.includes('2k')) qTag = '2K';
    else if (qStr.includes('1080')) qTag = '1080p';
    else if (qStr.includes('720')) qTag = '720p';
    else if (qStr.includes('480')) qTag = '480p';
    else if (qStr.includes('360')) qTag = '360p';
    else if (qStr.includes('240')) qTag = '240p';
    else if (qStr.includes('144')) qTag = '144p';
    else qTag = 'HD';
  }

  return `MediaVault_${clean}_${qTag}.${ext}`;
}

/**
 * Clean up all temporary files matching tempId
 */
function cleanupTempFiles(tempId) {
  try {
    if (!fs.existsSync(TEMP_DIR)) return;
    const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(`mv_${tempId}`));
    files.forEach(f => {
      try {
        const fullPath = path.join(TEMP_DIR, f);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      } catch (_) {}
    });
  } catch (_) {}
}

/**
 * Pure JavaScript extraction fallback using @distube/ytdl-core (Zero Binaries Needed)
 */
async function getInfoViaYtdlCore(url) {
  if (!ytdlCore) return null;
  try {
    console.log('[YouTube Service] Trying pure JS ytdl-core fallback...');
    const info = await ytdlCore.getInfo(url);
    const d = info.videoDetails;
    const formats = info.formats || [];

    const qualities = [];
    const seen = new Set();

    // Video formats with audio preferred
    const videoFormats = formats.filter(f => f.hasVideo && (f.qualityLabel || f.height));
    videoFormats.sort((a, b) => (b.height || 0) - (a.height || 0));

    videoFormats.forEach(f => {
      const label = f.qualityLabel || `${f.height}p`;
      if (!seen.has(label) && (f.hasAudio || qualities.length < 3)) {
        seen.add(label);
        qualities.push({
          formatId: String(f.itag),
          label: label,
          quality: (f.height || 0) >= 1080 ? `${label} HD` : label,
          container: f.container || 'mp4',
          type: 'video',
          size: f.contentLength ? formatBytes(parseInt(f.contentLength, 10)) : null,
          ext: 'mp4',
        });
      }
    });

    // Best audio
    const audioFormats = formats.filter(f => f.hasAudio && !f.hasVideo);
    if (audioFormats.length > 0) {
      audioFormats.sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0));
      qualities.push({
        formatId: 'mp3_best',
        label: 'Audio Only',
        quality: `${audioFormats[0].audioBitrate || 320}kbps MP3`,
        container: 'mp3',
        type: 'audio',
        size: audioFormats[0].contentLength ? formatBytes(parseInt(audioFormats[0].contentLength, 10)) : null,
        ext: 'mp3',
      });
    }

    return {
      success: true,
      id: d.videoId,
      title: d.title || 'YouTube Video',
      description: d.description ? d.description.substring(0, 300) : '',
      duration: parseInt(d.lengthSeconds, 10) || 0,
      durationFormatted: formatDuration(parseInt(d.lengthSeconds, 10) || 0),
      thumbnail: d.thumbnails?.[d.thumbnails.length - 1]?.url || '',
      channel: d.author?.name || 'YouTube Creator',
      channelUrl: d.author?.channel_url || '',
      viewCount: parseInt(d.viewCount, 10) || 0,
      likeCount: null,
      uploadDate: d.uploadDate || '',
      webpageUrl: url,
      qualities: qualities.slice(0, 8),
    };
  } catch (err) {
    console.warn('[YouTube Service] ytdl-core fallback failed:', err.message);
    return null;
  }
}

function cleanInputString(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '')
    .trim();
}

/**
 * Generate alternative candidate URLs for ambiguous characters in YouTube video IDs
 * (e.g. capital 'I' vs lowercase 'l', digit '0' vs uppercase 'O')
 */
function generateFuzzyCandidates(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return [];
  const id = extractVideoId(urlStr);
  if (!id) return [];
  const candidates = [];
  
  // Prioritize swapping 'I' <-> 'l' first (by far the most common visual confusion)
  for (let i = 1; i < id.length; i++) {
    if (id[i] === 'I') {
      const alt = id.substring(0, i) + 'l' + id.substring(i + 1);
      candidates.push(`https://www.youtube.com/watch?v=${alt}`);
    } else if (id[i] === 'l') {
      const alt = id.substring(0, i) + 'I' + id.substring(i + 1);
      candidates.push(`https://www.youtube.com/watch?v=${alt}`);
    }
  }

  // Then try 'O' <-> '0'
  for (let i = 1; i < id.length; i++) {
    if (id[i] === 'O') {
      const alt = id.substring(0, i) + '0' + id.substring(i + 1);
      candidates.push(`https://www.youtube.com/watch?v=${alt}`);
    } else if (id[i] === '0') {
      const alt = id.substring(0, i) + 'O' + id.substring(i + 1);
      candidates.push(`https://www.youtube.com/watch?v=${alt}`);
    }
  }
  return candidates;
}

function extractVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  const clean = cleanInputString(url);

  // 1. Try URL object parsing
  try {
    const raw = clean.startsWith('//') ? 'https:' + clean : (clean.startsWith('http') ? clean : 'https://' + clean);
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const isYtHost = host === 'youtu.be' || host.endsWith('.youtu.be') ||
                     host === 'youtube.com' || host.endsWith('.youtube.com') ||
                     host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');

    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0].split(/[?#]/)[0];
      if (/^[\w-]{11}$/.test(id)) return id;
    }

    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
      // Direct query parameter ?v= (any position in query string)
      if (parsed.searchParams.has('v')) {
        const v = parsed.searchParams.get('v');
        if (/^[\w-]{11}$/.test(v)) return v;
      }

      // Mobile web hash e.g. #/watch?v=...
      if (parsed.hash) {
        const hashMatch = parsed.hash.match(/[?&]v=([\w-]{11})/);
        if (hashMatch) return hashMatch[1];
        const hashPath = parsed.hash.match(/(?:shorts|live|embed|v)\/([\w-]{11})/);
        if (hashPath) return hashPath[1];
      }

      // Path segments /shorts/ID, /live/ID, /embed/ID, /v/ID
      const segments = parsed.pathname.split('/').filter(Boolean);
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i].toLowerCase();
        if (['shorts', 'live', 'embed', 'v'].includes(seg) && segments[i + 1]) {
          const id = segments[i + 1].split(/[?#]/)[0];
          if (/^[\w-]{11}$/.test(id)) return id;
        }
      }

      // Attribution redirect URLs
      if (parsed.searchParams.has('u')) {
        const m = parsed.searchParams.get('u').match(/[?&]v=([\w-]{11})/);
        if (m) return m[1];
      }
    }

    // If it is a valid URL with a hostname that is NOT a YouTube domain, do not extract
    if (!isYtHost && parsed.hostname) {
      return null;
    }
  } catch (_) {}

  // 2. Regex fallback (handles share text, dirty inputs, missing protocols)
  const shortMatch = clean.match(/(?:^|[^a-zA-Z0-9.-])youtu\.be\/([\w-]{11})/i);
  if (shortMatch) return shortMatch[1];

  const standardMatch = clean.match(/(?:^|[^a-zA-Z0-9.-])(?:(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtube-nocookie\.com))\/(?:(?:watch\?[^#\s"']*?[?&]v=|watch\?v=|shorts\/|live\/|embed\/|v\/))([\w-]{11})/i);
  if (standardMatch) return standardMatch[1];

  if (/(?:^|[^a-zA-Z0-9.-])(?:(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be))/i.test(clean)) {
    const anyV = clean.match(/[?&]v=([\w-]{11})/i);
    if (anyV) return anyV[1];
    const anyPath = clean.match(/(?:shorts|live|embed|v)\/([\w-]{11})/i);
    if (anyPath) return anyPath[1];
  }

  return null;
}

function canonicalizeYouTubeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const clean = cleanInputString(url);
  const videoId = extractVideoId(clean);
  if (videoId) {
    return `https://www.youtube.com/watch?v=${videoId}`;
  }
  const clipMatch = clean.match(/((?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)?youtube\.com\/clip\/[\w-]+)/i);
  if (clipMatch) {
    let u = clipMatch[1];
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }
  return clean.startsWith('//') ? 'https:' + clean : (clean.startsWith('http') ? clean : (clean ? 'https://' + clean : ''));
}

async function fetchFastOEmbedInfo(url) {
  try {
    const videoId = extractVideoId(url);
    if (!videoId) return null;
    const canonical = `https://www.youtube.com/watch?v=${videoId}`;
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(oembedUrl, { signal: controller.signal });
    clearTimeout(timeout);

    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || !data.title) return null;

    const thumbnail = data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    return {
      success: true,
      videoId,
      title: data.title,
      uploader: data.author_name || 'YouTube Creator',
      uploaderUrl: data.author_url || '',
      duration: 0,
      durationStr: 'Full Video',
      viewCount: 'Verified HD',
      thumbnail,
      webpageUrl: canonical,
      resolvedUrl: canonical,
      qualities: [
        { formatId: '2160p', label: '4K Ultra HD', quality: '4K Ultra HD (2160p Merged)', container: 'mp4', type: 'video', isProgressive: false, isInstant: false, ext: 'mp4' },
        { formatId: '1440p', label: '1440p 2K', quality: '1440p QHD 2K (Merged)', container: 'mp4', type: 'video', isProgressive: false, isInstant: false, ext: 'mp4' },
        { formatId: '1080p', label: '1080p Full HD', quality: '1080p Full HD (60FPS Merged)', container: 'mp4', type: 'video', isProgressive: false, isInstant: false, ext: 'mp4' },
        { formatId: '720p_instant', label: '720p HD (Instant)', quality: '720p HD — Starts in 1s (Zero Wait)', container: 'mp4', type: 'video', isProgressive: true, isInstant: true, ext: 'mp4' },
        { formatId: '480p', label: '480p', quality: '480p Standard (Merged)', container: 'mp4', type: 'video', isProgressive: false, isInstant: false, ext: 'mp4' },
        { formatId: '360p_instant', label: '360p (Instant)', quality: '360p Fast — Starts in 1s (Zero Wait)', container: 'mp4', type: 'video', isProgressive: true, isInstant: true, ext: 'mp4' },
        { formatId: 'mp3_best', label: 'Audio (MP3)', quality: '320kbps MP3 (HQ Audio Track)', container: 'mp3', type: 'audio', isInstant: true, ext: 'mp3' },
      ],
    };
  } catch (_) {
    return null;
  }
}

const activeWarmUpTasks = new Map();

/**
 * Non-blocking background stream-cache warm-up.
 * Triggered when fast oEmbed succeeds to pre-extract formats and stream URLs
 * so subsequent download requests hit the stream cache in < 1ms.
 */
function scheduleStreamCacheWarmUp(url, videoId) {
  if (!videoId || !ytStreamCache) return;

  const existing720 = ytStreamCache.getStreamInfo(videoId, '720p', 'video');
  const existing1080 = ytStreamCache.getStreamInfo(videoId, '1080p', 'video');
  if ((existing720 && isValidStreamEntry(existing720)) || (existing1080 && isValidStreamEntry(existing1080))) {
    return;
  }

  if (activeWarmUpTasks.has(videoId)) {
    return;
  }

  console.log(`[YouTube StreamCache] 🚀 Non-blocking pre-warm initiated for: ${videoId}`);
  const task = (async () => {
    try {
      await fetchVideoInfoInternal(url);
      console.log(`[YouTube StreamCache] ✅ Non-blocking pre-warm completed for: ${videoId}`);
    } catch (err) {
      console.warn(`[YouTube StreamCache] Non-blocking pre-warm failed for ${videoId}:`, err.message);
    } finally {
      activeWarmUpTasks.delete(videoId);
    }
  })();

  activeWarmUpTasks.set(videoId, task);
}

/**
 * Fetches video metadata and available qualities from YouTube
 */
async function getVideoInfo(rawUrl) {
  const url = canonicalizeYouTubeUrl(rawUrl);
  if (!isSafeUrl(url) || !isYouTubeUrl(url)) {
    return { success: false, error: 'Invalid or restricted URL format' };
  }

  const videoId = extractVideoId(url);
  const cacheKey = videoId || url;
  if (ytInfoCache) {
    const cached = ytInfoCache.get(cacheKey);
    if (cached) {
      console.log(`[YouTube Cache] ⚡ In-Memory Cache HIT (<1ms): "${cached.title}" (${cacheKey})`);
      scheduleStreamCacheWarmUp(url, videoId);
      return cached;
    }
  }

  // FAST PATH 1: Instant oEmbed lookup (<200ms)
  const fastInfo = await fetchFastOEmbedInfo(url);
  if (fastInfo) {
    console.log(`[YouTube FastPath] ✅ Loaded via oEmbed in <200ms: "${fastInfo.title}"`);
    if (ytInfoCache) ytInfoCache.set(cacheKey, fastInfo);
    scheduleStreamCacheWarmUp(url, videoId);
    return fastInfo;
  }

  // FAST PATH 2: Instant oEmbed candidate lookup (for URLs with typos)
  const candidates = generateFuzzyCandidates(url);
  for (const altUrl of candidates) {
    const altFast = await fetchFastOEmbedInfo(altUrl);
    if (altFast) {
      console.log(`[YouTube FastPath] ✅ Auto-corrected typo via oEmbed in <300ms: "${altFast.title}"`);
      if (ytInfoCache) ytInfoCache.set(cacheKey, altFast);
      scheduleStreamCacheWarmUp(altUrl, extractVideoId(altUrl) || videoId);
      return altFast;
    }
  }

  // Pre-resolve standalone binary
  try {
    await ensureYtDlpReady();
  } catch (_) {}

  // Fallback to yt-dlp probe if oEmbed is unavailable
  let result = await fetchVideoInfoInternal(url);
  if (result.success) {
    if (ytInfoCache) ytInfoCache.set(cacheKey, result);
    return result;
  }

  for (const altUrl of candidates) {
    console.log(`[YouTube] Trying auto-corrected candidate URL with yt-dlp: ${altUrl}`);
    const altResult = await fetchVideoInfoInternal(altUrl);
    if (altResult.success) {
      console.log(`[YouTube] ✅ Auto-corrected successfully to: ${altResult.title}`);
      if (ytInfoCache) ytInfoCache.set(cacheKey, altResult);
      return altResult;
    }
  }

  return result;
}

function fetchVideoInfoInternal(url, clientAttempt = 0, useCookies = true) {
  // Ensure yt-dlp binary is ready
  const ytdlpBin = getYtDlpPathSync();
  const ffmpegBin = getFfmpegPath();
  const ffmpegDir = path.dirname(ffmpegBin);
  const cookiesFile = useCookies ? resolveCookiesFile() : null;

  return new Promise((resolve) => {
    let resolved = false;

    function safeResolve(data) {
      if (resolved) return;
      resolved = true;
      resolve(data);
    }

    const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;
    const clientProfiles = ['default', 'mweb'];
    const playerClients = clientProfiles[clientAttempt] || 'default';

    const args = [
      '--cache-dir', YT_CACHE_DIR,
      ...getProxyArgs(),
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      ...(playerClients !== 'default' ? ['--extractor-args', `youtube:player_client=${playerClients}`] : []),
      ...getJsRuntimeArgs(),
      ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
      ...(cookiesFile && fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
      '--socket-timeout', '20',
      '--',
      url,
    ];

    let proc;
    try {
      proc = spawn(ytdlpBin, args);
    } catch (err) {
      console.warn('[YouTube] Failed to spawn yt-dlp, switching to fallback:', err.message);
      getInfoViaYtdlCore(url).then(fb => {
        if (fb) return safeResolve(fb);
        safeResolve({ success: false, error: 'Could not fetch video. Please check the URL.' });
      });
      return;
    }

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('error', async (err) => {
      console.warn('[YouTube] yt-dlp spawn error (e.g. ENOENT):', err.message);
      const fallback = await getInfoViaYtdlCore(url);
      if (fallback) return safeResolve(fallback);
      safeResolve({ success: false, error: 'Video extraction service is initializing. Please try again in 10 seconds.' });
    });

    // Increased timeout: 40s so player JS extraction can finish without early abortion
    const timeout = setTimeout(async () => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        if (clientAttempt < clientProfiles.length - 1) {
          console.log(`[YouTube] Timeout with ${playerClients}, retrying next client profile...`);
          const retryResult = await fetchVideoInfoInternal(url, clientAttempt + 1);
          return safeResolve(retryResult);
        }
        const fallback = await getInfoViaYtdlCore(url);
        if (fallback) return safeResolve(fallback);
        safeResolve({ success: false, error: 'Video info fetch timed out. Please try again.' });
      }
    }, 40000);

    proc.on('close', async (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !stdout.trim()) {
        console.warn(`[YouTube] yt-dlp (${playerClients}) closed with error, code:`, code, 'stderr:', stderr.trim());

        const errLower = (stderr || '').toLowerCase();
        const isUnavailable = errLower.includes('unavailable') || errLower.includes('does not exist');

        // If bot detection or sign-in challenge encountered, rotate WARP IP and retry!
        if (!isUnavailable && (errLower.includes('bot') || errLower.includes('sign in'))) {
          console.log('[YouTube] Bot challenge encountered. Rotating WARP IP and retrying...');
          await rotateWarpIp();
          const retryAfterRotate = await fetchVideoInfoInternal(url, clientAttempt, false);
          if (retryAfterRotate && retryAfterRotate.success) {
            return safeResolve(retryAfterRotate);
          }
        }

        // Fallback 1: If it failed with cookies, retry WITHOUT cookies!
        if (useCookies && cookiesFile) {
          console.log('[YouTube] Run with cookies failed, retrying cleanly without cookies...');
          const retryNoCookies = await fetchVideoInfoInternal(url, clientAttempt, false);
          if (retryNoCookies && retryNoCookies.success) {
            return safeResolve(retryNoCookies);
          }
        }

        // Fallback retry with next client profile ONLY IF the video wasn't marked unavailable
        if (!isUnavailable && clientAttempt < clientProfiles.length - 1) {
          const nextProfile = clientProfiles[clientAttempt + 1];
          console.log(`[YouTube] Retrying video extraction with ${nextProfile} client...`);
          const retryResult = await fetchVideoInfoInternal(url, clientAttempt + 1, false);
          if (retryResult && retryResult.success) {
            return safeResolve(retryResult);
          }
        }

        // Only try ytdl-core if video wasn't marked unavailable (prevents masking typo URLs)
        if (!isUnavailable) {
          const fallback = await getInfoViaYtdlCore(url);
          if (fallback) return safeResolve(fallback);
        }

        let userFacingError = 'Could not fetch video info. Please check the URL.';
        if (errLower.includes('unavailable') || errLower.includes('does not exist')) {
          userFacingError = 'This YouTube video is unavailable or has been removed by the creator. Please check the link.';
        } else if (errLower.includes('private')) {
          userFacingError = 'This YouTube video is private. Only authorized viewers can access it.';
        } else if (errLower.includes('sign in') || errLower.includes('bot')) {
          userFacingError = 'YouTube requires sign-in verification for this video. Please try another video.';
        }

        return safeResolve({
          success: false,
          error: userFacingError,
          rawError: stderr.trim().split('\n')[0] || undefined,
        });
      }

      try {
        const data = JSON.parse(stdout.trim());
        if (data && data.id && Array.isArray(data.formats)) {
          warmStreamCacheFromFormats(data.id, data.formats);
        }
        const qualities = extractQualities(data.formats || []);

        const result = {
          success: true,
          id:          data.id,
          title:       data.title || 'YouTube Video',
          description: data.description ? data.description.substring(0, 300) : '',
          fullDescription: data.description || '',
          duration:    data.duration || 0,
          durationFormatted: formatDuration(data.duration),
          thumbnail:   data.thumbnail || (data.thumbnails && data.thumbnails[0]?.url) || '',
          channel:     data.uploader || data.channel || 'Unknown Creator',
          channelId:   data.channel_id || data.uploader_id || null,
          channelUrl:  data.uploader_url || data.channel_url || '',
          viewCount:   data.view_count || 0,
          likeCount:   data.like_count || null,
          uploadDate:  data.upload_date || '',
          categories:  Array.isArray(data.categories) ? data.categories : [],
          tags:        Array.isArray(data.tags) ? data.tags : [],
          webpageUrl:  data.webpage_url || url,
          qualities,
        };

        safeResolve(result);
      } catch (err) {
        const fallback = await getInfoViaYtdlCore(url);
        if (fallback) return safeResolve(fallback);
        safeResolve({ success: false, error: 'Failed to parse video information.' });
      }
    });
  });
}

function extractQualities(formats) {
  const qualities = [];
  const targetHeights = [2160, 1440, 1080, 720, 480, 360];
  const seenLabels = new Set();

  for (const targetH of targetHeights) {
    const label = `${targetH}p`;
    if (seenLabels.has(label)) continue;

    const dashMatch = (formats || [])
      .filter(f => f.vcodec !== 'none' && (f.height === targetH || (f.format_note && f.format_note.includes(`${targetH}p`))))
      .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];

    const progressive = (formats || [])
      .filter(f => f.vcodec !== 'none' && f.acodec !== 'none' && f.height === targetH &&
        (f.ext === 'mp4' || (f.container && f.container.includes('mp4'))) &&
        (!f.vcodec || f.vcodec.startsWith('avc1') || f.vcodec.startsWith('h264'))
      )[0];

    if (dashMatch || progressive) {
      seenLabels.add(label);
      // Prefer compatible progressive format (e.g. format 22 for 720p) if present and valid; otherwise use DASH
      const best = (progressive && (targetH === 720 || targetH === 360)) ? progressive : (dashMatch || progressive);
      const isProgressiveChoice = best === progressive;
      const formatId = isProgressiveChoice ? `${best.format_id}` : (dashMatch ? `${best.format_id}+bestaudio` : `${best.format_id}`);
      const sizeBytes = best.filesize || best.filesize_approx;

      qualities.push({
        formatId,
        label,
        quality: targetH >= 1080 ? `${label} Ultra HD` : `${label} HD`,
        container: 'mp4',
        type: 'video',
        size: formatBytes(sizeBytes),
        ext: 'mp4',
        rangeEligible: isRangeEngineEligible(formatId, 'video'),
      });
    }
  }

  // Guarantee standard options (4K, 2K, 1080p, 720p, 480p, 360p) so the user always has all choices:
  const standardTiers = [
    { label: '2160p', targetH: 2160, title: '4K Ultra HD (Direct Stream)', isInstant: true },
    { label: '1440p', targetH: 1440, title: '1440p 2K QHD (Direct Stream)', isInstant: true },
    { label: '1080p', targetH: 1080, title: '1080p Full HD (Direct Stream)', isInstant: true },
    { label: '720p',  targetH: 720,  title: '720p HD (Direct Stream)', isInstant: true },
    { label: '480p',  targetH: 480,  title: '480p SD (Direct Stream)', isInstant: true },
    { label: '360p',  targetH: 360,  title: '360p Fast (Starts in 1s)', isInstant: true },
  ];

  for (const tier of standardTiers) {
    if (!seenLabels.has(tier.label)) {
      seenLabels.add(tier.label);
      qualities.push({
        formatId: tier.label,
        label: tier.label,
        quality: tier.title,
        container: 'mp4',
        type: 'video',
        isInstant: true,
        size: null,
        ext: 'mp4',
        rangeEligible: isRangeEngineEligible(tier.label, 'video'),
      });
    }
  }

  // Ensure isInstant flag is set on all items (all formats stream directly without waiting)
  qualities.forEach(q => {
    q.isInstant = true;
  });

  // Sort qualities descending by resolution
  qualities.sort((a, b) => {
    const hA = parseInt(a.label, 10) || 0;
    const hB = parseInt(b.label, 10) || 0;
    return hB - hA;
  });

  // Audio option
  qualities.push({
    formatId:  'mp3_best',
    label:     'Audio Only',
    quality:   '320kbps MP3 (HQ Audio Track)',
    container: 'mp3',
    type:      'audio',
    isInstant: true,
    size:      null,
    ext:       'mp3',
  });

  return qualities;
}

/**
 * Semaphore: limits concurrent disk-buffer downloads on the 1-vCPU server.
 * The live-stream path (streamMediaToResponse) is NOT throttled — only the
 * heavy disk-download + ffmpeg mux fallback path is limited.
 * Max 2 concurrent jobs prevents CPU-credit exhaustion on Lightsail.
 */
const MAX_DISK_DOWNLOAD_JOBS = 2;
let activeDiskDownloads = 0;

/**
 * Downloads a video or extracts genuine MP3 audio to a temporary file.
 * Throttled by MAX_DISK_DOWNLOAD_JOBS to prevent CPU starvation on 1-vCPU instances.
 */
async function downloadToTempFile(rawUrl, formatId = null, type = 'video') {
  if (activeDiskDownloads >= MAX_DISK_DOWNLOAD_JOBS) {
    throw new Error('Server is processing other downloads. Please try again in a moment.');
  }
  activeDiskDownloads++;
  const url = canonicalizeYouTubeUrl(rawUrl);
  try {
    await ensureYtDlpReady();
  } catch (_) {}

  try {
    const result = await downloadToTempFileInternal(url, formatId, type);
    return result;
  } catch (err) {
    const candidates = generateFuzzyCandidates(url);
    for (const altUrl of candidates) {
      try {
        console.log(`[YouTube Download] Retrying with candidate URL: ${altUrl}`);
        const result = await downloadToTempFileInternal(altUrl, formatId, type);
        return result;
      } catch (_) {}
    }
    throw err;
  } finally {
    activeDiskDownloads--;
  }
}

function downloadToTempFileInternal(url, formatId = null, type = 'video', clientAttempt = 0, useCookies = true) {
  const ytdlpBin = getYtDlpPathSync();
  const ffmpegBin = getFfmpegPath();
  const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;
  const cookiesFile = useCookies ? resolveCookiesFile() : null;

  return new Promise((resolve, reject) => {
    const isAudio = type === 'audio' || formatId === 'mp3_best';
    const ext = isAudio ? 'mp3' : 'mp4';

    // On Linux/production, try android client FIRST — it uses different CDN URLs that
    // don't require PO tokens, bypassing the CDN rejection that blocks format 22 (720p
    // progressive) and DASH 720p from the default web client through WARP.
    // Falls back to default then mweb if android also fails.
    const clientProfiles = process.platform === 'linux'
      ? (isAudio ? ['default', 'mweb'] : ['android', 'default', 'mweb'])
      : ['default', 'mweb'];
    const selectedProfile = clientProfiles[clientAttempt] || 'default';

    const tempId = crypto.randomBytes(8).toString('hex');
    const tempTemplate = path.join(TEMP_DIR, `mv_${tempId}.%(ext)s`);
    const expectedPath = path.join(TEMP_DIR, `mv_${tempId}.${ext}`);

    const formatSelector = buildFormatSelector(formatId, isAudio);

    let args = [
      '--cache-dir', YT_CACHE_DIR,
      ...getProxyArgs(),
      ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--no-part',
      ...(process.platform === 'win32' ? ['--windows-filenames'] : []),
      ...(selectedProfile !== 'default' ? ['--extractor-args', `youtube:player_client=${selectedProfile}`] : []),
      ...getJsRuntimeArgs(),
      ...(cookiesFile && fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
      // WARP/Privoxy delivers at ~19 KB/s. A 720p file (~2.5 MB) needs ~130s to transfer.
      // Old value of 60s was cutting the download mid-transfer and causing HTTP 500.
      // 300s gives the proxy enough time for files up to ~5 MB at WARP speed.
      '--socket-timeout', '300',
      '--retries', '3',
      '--fragment-retries', '3',
      // On Linux/production the WARP proxy (127.0.0.1:8118) is a single shared tunnel.
      // Opening 8 parallel fragment connections overwhelms it → yt-dlp failure.
      // 2 fragments keeps the proxy load manageable without sacrificing reliability.
      '--concurrent-fragments', process.platform === 'linux' ? '2' : '8',
      '--buffer-size', '1024K',
      '--downloader-args', 'ffmpeg_i:-probesize 32K -analyzeduration 100000',
      '-o', tempTemplate,
    ];

    const is4K = !isAudio && formatId && (String(formatId).includes('2160') || String(formatId).includes('4k') || String(formatId).includes('1440') || String(formatId).includes('2k'));
    const mergeFormat = is4K ? 'mkv' : 'mp4';
    if (isAudio) {
      args.push('-f', formatSelector, '-x', '--audio-format', 'mp3', '--audio-quality', '0');
    } else {
      args.push(
        '-f', formatSelector,
        '--merge-output-format', mergeFormat,
        ...(is4K ? [] : ['--postprocessor-args', 'ffmpeg:-movflags +faststart'])
      );
    }

    args.push('--', url);

    console.log(`[YouTube] Starting download (${selectedProfile}, cookies: ${!!cookiesFile}): ${url} -> ${expectedPath}`);

    const proxyUrl = process.env.YOUTUBE_PROXY || process.env.HTTP_PROXY || process.env.HTTPS_PROXY || (process.platform === 'linux' ? 'http://127.0.0.1:8118' : null);
    const spawnEnv = {
      ...process.env,
      ...(proxyUrl ? { http_proxy: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl } : {}),
    };

    let proc;
    try {
      proc = spawn(ytdlpBin, args, { env: spawnEnv });
    } catch (err) {
      return fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
    }

    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('error', (err) => {
      console.warn('[YouTube] Spawn error, trying ytdlCore fallback:', err.message);
      fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
    });

    const maxTimeoutMs = isAudio ? 180000 : 600000; // 10 mins for high-res 4K/1080p video downloads
    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        console.warn(`[YouTube] Download process timed out after ${maxTimeoutMs / 1000}s, terminating...`);
        try { proc.kill('SIGKILL'); } catch (_) {}
        cleanupTempFiles(tempId);
        if (isAudio) {
          fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
        } else {
          reject(new Error('Video download timed out. The file may be very large or network speed slow.'));
        }
      }
    }, maxTimeoutMs);

    proc.on('close', async (code) => {
      clearTimeout(timeout);

      if (code !== 0) {
        console.warn(`[YouTube] Download failed with code ${code}, stderr:`, stderr.trim());

        const errLower = (stderr || '').toLowerCase();
        const isUnavailable = errLower.includes('unavailable') || errLower.includes('does not exist');

        if (isUnavailable) {
          cleanupTempFiles(tempId);
          return reject(new Error('Video unavailable. This video is unavailable'));
        }

        // Retry with next client profile while keeping cookies
        if (clientAttempt < clientProfiles.length - 1) {
          cleanupTempFiles(tempId);
          return downloadToTempFileInternal(url, formatId, type, clientAttempt + 1, useCookies).then(resolve).catch(reject);
        }

        cleanupTempFiles(tempId);
        return reject(new Error(stderr.trim() || 'Download failed'));
      }

      let finalFilePath = expectedPath;
      if (!fs.existsSync(finalFilePath)) {
        const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(`mv_${tempId}`) && (f.endsWith('.mp4') || f.endsWith('.mp3') || f.endsWith('.mkv') || f.endsWith('.webm')));
        if (files.length > 0) finalFilePath = path.join(TEMP_DIR, files[0]);
      }

      if (fs.existsSync(finalFilePath)) {
        const stats = fs.statSync(finalFilePath);
        const actualExt = path.extname(finalFilePath).replace('.', '') || ext;
        if (stats.size > 1000) {
          return resolve({
            filePath: finalFilePath,
            ext: actualExt,
            size: stats.size,
            cleanup: () => cleanupTempFiles(tempId),
          });
        }
      }

      // If client attempt failed, retry with next client profile
      if (clientAttempt < clientProfiles.length - 1) {
        const nextProfile = clientProfiles[clientAttempt + 1];
        console.log(`[YouTube Download] Attempt with ${selectedProfile} failed, retrying with ${nextProfile}...`);
        cleanupTempFiles(tempId);
        try {
          const retryRes = await downloadToTempFileInternal(url, formatId, type, clientAttempt + 1);
          return resolve(retryRes);
        } catch (_) {}
      }

      cleanupTempFiles(tempId);
      if (isAudio) {
        fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
      } else {
        reject(new Error('Could not process video with the requested resolution. Please try another quality.'));
      }
    });
  });
}

function fallbackDownloadYtdlCore(url, targetPath, isAudio, resolve, reject, tempId) {
  if (!ytdlCore) return reject(new Error('Downloader service is unavailable.'));
  console.log('[YouTube Service] Running pure JS ytdl-core stream fallback...');

  try {
    const stream = ytdlCore(url, {
      quality: isAudio ? 'highestaudio' : 'highest',
      filter: isAudio ? 'audioonly' : 'videoandaudio',
    });

    const out = fs.createWriteStream(targetPath);
    stream.pipe(out);

    out.on('finish', () => {
      if (fs.existsSync(targetPath)) {
        const stats = fs.statSync(targetPath);
        return resolve({
          filePath: targetPath,
          ext: isAudio ? 'mp3' : 'mp4',
          size: stats.size,
          cleanup: () => cleanupTempFiles(tempId),
        });
      }
      reject(new Error('Download stream completed but file was not saved.'));
    });

    out.on('error', (err) => {
      cleanupTempFiles(tempId);
      reject(err);
    });
    stream.on('error', (err) => {
      cleanupTempFiles(tempId);
      reject(err);
    });
  } catch (err) {
    cleanupTempFiles(tempId);
    reject(err);
  }
}

function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return '0:00';
  const sec = parseInt(seconds, 10);
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
  return `${mins}:${String(remSec).padStart(2, '0')}`;
}

function isYouTubeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const clean = cleanInputString(url);
  try {
    const raw = clean.startsWith('//') ? 'https:' + clean : (clean.startsWith('http') ? clean : 'https://' + clean);
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const isYtHost = host === 'youtube.com' || host.endsWith('.youtube.com') ||
                     host === 'youtu.be' || host.endsWith('.youtu.be') ||
                     host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
    if (!isYtHost) return false;
  } catch (_) {
    const ytDomainPattern = /(?:^|[^a-zA-Z0-9.-])(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be|youtube-nocookie\.com)(?:[:/]|$)/i;
    if (!ytDomainPattern.test(clean)) return false;
  }
  if (extractVideoId(clean)) return true;
  if (/(?:^|[^a-zA-Z0-9.-])(?:(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be))\/clip\/[\w-]+/i.test(clean)) return true;
  return false;
}

function buildFormatSelector(formatId, isAudio) {
  if (isAudio) {
    return 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/140/251/ba';
  }
  const aacAudio = '(140/bestaudio[ext=m4a]/bestaudio)';
  if (!formatId) {
    return `bestvideo[height=1080]+${aacAudio}/bestvideo[height<=1080][height>720]+${aacAudio}/bestvideo[height<=1080]+${aacAudio}/22/best`;
  }
  const f = String(formatId).toLowerCase();

  // 4K Ultra HD (2160p)
  if (f.includes('2160') || f.includes('4k')) {
    return `bestvideo[height=2160]+${aacAudio}/bestvideo[height=2160]+bestaudio/bestvideo[height>1440]+${aacAudio}/bestvideo[height>1440]+bestaudio/bestvideo[height<=2160]+${aacAudio}/best[height<=2160]/best`;
  }

  // 2K QHD (1440p)
  if (f.includes('1440') || f.includes('2k')) {
    return `bestvideo[height=1440]+${aacAudio}/bestvideo[height=1440]+bestaudio/bestvideo[height<=1440][height>1080]+${aacAudio}/bestvideo[height<=1440]+${aacAudio}/best[height<=1440]/best`;
  }

  // 1080p Full HD
  if (f.includes('1080')) {
    return `bestvideo[height=1080][vcodec^=avc1]+${aacAudio}/bestvideo[height=1080]+${aacAudio}/bestvideo[height<=1080][height>720]+${aacAudio}/bestvideo[height<=1080]+${aacAudio}/best[height<=1080]/best`;
  }

  // 720p HD (Instant & Standard)
  if (f.includes('720')) {
    return `22/bestvideo[height=720][vcodec^=avc1]+${aacAudio}/bestvideo[height=720]+${aacAudio}/bestvideo[height<=720][height>480]+${aacAudio}/bestvideo[height<=720]+${aacAudio}/best[height<=720]/best`;
  }

  // 480p SD
  if (f.includes('480')) {
    return `bestvideo[height=480]+${aacAudio}/bestvideo[height<=480][height>360]+${aacAudio}/bestvideo[height<=480]+${aacAudio}/best[height<=480]/best`;
  }

  // 360p Fast / SD
  if (f.includes('360') || f === '18') {
    return `18/bestvideo[height=360]+${aacAudio}/best[height<=360]`;
  }

  // 240p
  if (f.includes('240')) {
    return `bestvideo[height=240]+${aacAudio}/best[height<=240]`;
  }

  // 144p
  if (f.includes('144')) {
    return `bestvideo[height=144]+${aacAudio}/best[height<=144]`;
  }

  if (formatId.includes('+')) {
    return `${formatId}`;
  }
  return `${formatId}+${aacAudio}/${formatId}`;
}

const SUPPORTED_RANGE_VIDEO_ITAGS = new Set([
  '22',   // 720p progressive MP4
  '136',  // 720p DASH video
  '137',  // 1080p DASH video
  '298',  // 720p60 DASH video
  '299',  // 1080p60 DASH video
  '302',  // 720p60 HFR
  '303',  // 1080p60 HFR
]);

const SUPPORTED_RANGE_LABELS = new Set([
  '720p',
  '720p_instant',
  '1080p',
  '1080p_instant',
  '720',
  '1080',
]);

function isRangeEngineEligible(formatId, type = 'video') {
  if (type === 'audio') return false;
  if (!formatId || typeof formatId !== 'string') return false;

  const clean = formatId.trim().toLowerCase();
  if (!clean || clean === 'mp3_best' || clean === 'audio' || clean === 'default') return false;

  // If clean is a known label
  if (SUPPORTED_RANGE_LABELS.has(clean)) return true;

  // Parse composite selectors like "136+bestaudio", "137+140", "136"
  const primarySelector = clean.split('/')[0].trim();
  const parts = primarySelector.split('+');
  const videoPart = parts[0].trim();

  if (SUPPORTED_RANGE_VIDEO_ITAGS.has(videoPart)) {
    return true;
  }

  if (SUPPORTED_RANGE_LABELS.has(videoPart)) {
    return true;
  }

  return false;
}

function isValidGoogleVideoUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return hostname === 'googlevideo.com' || hostname.endsWith('.googlevideo.com');
  } catch (_) {
    return false;
  }
}

function isValidStreamEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (!isValidGoogleVideoUrl(entry.videoUrl)) return false;
  if (entry.audioUrl && !isValidGoogleVideoUrl(entry.audioUrl)) return false;
  if (ytStreamCache && ytStreamCache.isExpired(entry)) return false;
  return true;
}

/**
 * Warm stream cache from formats array extracted by yt-dlp --dump-json
 */
function warmStreamCacheFromFormats(videoId, formats) {
  if (!ytStreamCache || !videoId || !Array.isArray(formats)) return;

  const audioFormats = formats
    .filter(f => f && f.url && f.acodec !== 'none' && f.vcodec === 'none')
    .sort((a, b) => (b.tbr || 0) - (a.tbr || 0));
  const bestAudio = audioFormats[0] || null;

  // 720p Progressive (format 22)
  const p720 = formats
    .filter(f => f && f.url && f.vcodec !== 'none' && f.acodec !== 'none' && (f.height === 720 || String(f.format_id) === '22'))[0];

  // 720p DASH video (prefer AVC1 format 136/298/etc from SUPPORTED_RANGE_VIDEO_ITAGS)
  const v720 = formats
    .filter(f => f && f.url && f.vcodec !== 'none' && f.acodec === 'none' && (f.height === 720 || (f.format_note && f.format_note.includes('720p'))) && (SUPPORTED_RANGE_VIDEO_ITAGS.has(String(f.format_id)) || String(f.format_id) === '136'))
    .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0] || formats
    .filter(f => f && f.url && f.vcodec !== 'none' && f.acodec === 'none' && (f.height === 720 || (f.format_note && f.format_note.includes('720p'))))
    .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];

  // Cache all DASH formats that pair with bestAudio
  if (bestAudio) {
    const audioClen = bestAudio.filesize || bestAudio.filesize_approx || parseInt(bestAudio.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const audioEntry = {
      videoUrl: null,
      audioUrl: bestAudio.url,
      videoItag: null,
      audioItag: String(bestAudio.format_id),
      videoClen: null,
      audioClen: audioClen || null,
    };
    ytStreamCache.setStreamInfo(videoId, 'mp3_best', 'audio', audioEntry);
    ytStreamCache.setStreamInfo(videoId, 'audio', 'audio', audioEntry);
    ytStreamCache.setStreamInfo(videoId, String(bestAudio.format_id), 'audio', audioEntry);

    for (const f of formats) {
      if (!f || !f.url || f.vcodec === 'none' || f.acodec !== 'none') continue;
      const itagStr = String(f.format_id);
      if (SUPPORTED_RANGE_VIDEO_ITAGS.has(itagStr)) {
        const videoClen = f.filesize || f.filesize_approx || parseInt(f.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
        const entry = {
          videoUrl: f.url,
          audioUrl: bestAudio.url,
          videoItag: itagStr,
          audioItag: String(bestAudio.format_id),
          videoClen: videoClen || null,
          audioClen: audioClen || null,
        };
        ytStreamCache.setStreamInfo(videoId, `${itagStr}+bestaudio`, 'video', entry);
        ytStreamCache.setStreamInfo(videoId, `${itagStr}+${bestAudio.format_id}`, 'video', entry);
        ytStreamCache.setStreamInfo(videoId, itagStr, 'video', entry);
      }
    }
  }

  if (v720 && bestAudio) {
    const videoClen = v720.filesize || v720.filesize_approx || parseInt(v720.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const audioClen = bestAudio.filesize || bestAudio.filesize_approx || parseInt(bestAudio.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const entry720 = {
      videoUrl: v720.url,
      audioUrl: bestAudio.url,
      videoItag: String(v720.format_id),
      audioItag: String(bestAudio.format_id),
      videoClen: videoClen || null,
      audioClen: audioClen || null,
    };
    ytStreamCache.setStreamInfo(videoId, '720p', 'video', entry720);
    ytStreamCache.setStreamInfo(videoId, '720p_instant', 'video', entry720);
    ytStreamCache.setStreamInfo(videoId, `${v720.format_id}+bestaudio`, 'video', entry720);
    ytStreamCache.setStreamInfo(videoId, `${v720.format_id}+140`, 'video', entry720);
    ytStreamCache.setStreamInfo(videoId, String(v720.format_id), 'video', entry720);
  }

  // If progressive format 22 exists, prefer it as 720p stream per Fix 6
  if (p720) {
    const videoClen = p720.filesize || p720.filesize_approx || parseInt(p720.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const entryProg720 = {
      videoUrl: p720.url,
      audioUrl: null,
      videoItag: String(p720.format_id),
      audioItag: null,
      videoClen: videoClen || null,
      audioClen: null,
    };
    ytStreamCache.setStreamInfo(videoId, '22', 'video', entryProg720);
    ytStreamCache.setStreamInfo(videoId, '720p_prog', 'video', entryProg720);
    ytStreamCache.setStreamInfo(videoId, '720p', 'video', entryProg720);
    ytStreamCache.setStreamInfo(videoId, '720p_instant', 'video', entryProg720);
  }

  // 1080p DASH video
  const v1080 = formats
    .filter(f => f && f.url && f.vcodec !== 'none' && (f.height === 1080 || (f.format_note && f.format_note.includes('1080p'))) && (String(f.format_id) === '137' || f.vcodec?.startsWith('avc1') || f.vcodec?.startsWith('h264')) && (f.filesize || f.url?.includes('clen=')))
    .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0] || formats
    .filter(f => f && f.url && f.vcodec !== 'none' && (f.height === 1080 || (f.format_note && f.format_note.includes('1080p'))))
    .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];

  if (v1080 && bestAudio) {
    const videoClen = v1080.filesize || v1080.filesize_approx || parseInt(v1080.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const audioClen = bestAudio.filesize || bestAudio.filesize_approx || parseInt(bestAudio.url.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const entry1080 = {
      videoUrl: v1080.url,
      audioUrl: bestAudio.url,
      videoItag: String(v1080.format_id),
      audioItag: String(bestAudio.format_id),
      videoClen: videoClen || null,
      audioClen: audioClen || null,
    };
    ytStreamCache.setStreamInfo(videoId, '1080p', 'video', entry1080);
    ytStreamCache.setStreamInfo(videoId, '1080p_instant', 'video', entry1080);
    ytStreamCache.setStreamInfo(videoId, `${v1080.format_id}+bestaudio`, 'video', entry1080);
    ytStreamCache.setStreamInfo(videoId, `${v1080.format_id}+140`, 'video', entry1080);
    ytStreamCache.setStreamInfo(videoId, String(v1080.format_id), 'video', entry1080);
  }

  // 360p progressive (format 18)
  const p360 = formats
    .filter(f => f && f.url && f.vcodec !== 'none' && f.acodec !== 'none' && f.height === 360)[0];
  if (p360) {
    const entry360 = {
      videoUrl: p360.url,
      audioUrl: null,
      videoItag: String(p360.format_id),
    };
    ytStreamCache.setStreamInfo(videoId, '360p_instant', 'video', entry360);
    ytStreamCache.setStreamInfo(videoId, '360p', 'video', entry360);
    ytStreamCache.setStreamInfo(videoId, '18', 'video', entry360);
  }
}

/**
 * Resolve direct video & audio stream URLs for a video format
 * First checks ytStreamCache; if miss, uses fast yt-dlp -g
 */
async function resolveStreamUrls(url, formatId, type = 'video') {
  const videoId = extractVideoId(url);
  if (!videoId) return null;
  const isAudio = type === 'audio' || formatId === 'mp3_best';

  // 1. Check cache first with candidate keys
  if (ytStreamCache) {
    const candidateKeys = [formatId];
    if (formatId) {
      const cleanFmt = String(formatId).trim().toLowerCase();
      const primary = cleanFmt.split('/')[0].trim();
      const videoPart = primary.split('+')[0].trim();

      if (videoPart) {
        candidateKeys.push(`${videoPart}+bestaudio`);
        candidateKeys.push(videoPart);
        candidateKeys.push(`${videoPart}+140`);
      }

      if (['22', '136', '298', '302'].includes(videoPart) || cleanFmt.includes('720')) {
        candidateKeys.push('720p', '720p_instant', '22', '720p_prog', '136+bestaudio', '298+bestaudio', '136', '298');
      } else if (['137', '299', '303'].includes(videoPart) || cleanFmt.includes('1080')) {
        candidateKeys.push('1080p', '1080p_instant', '137+bestaudio', '299+bestaudio', '137', '299');
      } else if (['18'].includes(videoPart) || cleanFmt.includes('360')) {
        candidateKeys.push('360p_instant', '360p', '18');
      }
    }

    if (isAudio || type === 'audio') {
      candidateKeys.push('mp3_best', 'audio', '140', '251');
    }

    for (const key of candidateKeys) {
      if (!key) continue;
      const cached = ytStreamCache.getStreamInfo(videoId, key, type);
      if (cached && isValidStreamEntry(cached)) {
        console.log(`[YouTube StreamCache] ⚡ Cache HIT for ${videoId}:${key} (requested: ${formatId})`);
        return cached;
      }
    }

    // If an in-flight background warm-up is already running for this video, await it briefly
    if (activeWarmUpTasks && activeWarmUpTasks.has(videoId)) {
      try {
        console.log(`[YouTube StreamCache] ⏳ In-flight pre-warm detected for ${videoId}, waiting for completion...`);
        await Promise.race([
          activeWarmUpTasks.get(videoId),
          new Promise(r => setTimeout(r, 4000))
        ]);
        for (const key of candidateKeys) {
          if (!key) continue;
          const cached = ytStreamCache.getStreamInfo(videoId, key, type);
          if (cached && isValidStreamEntry(cached)) {
            console.log(`[YouTube StreamCache] ⚡ Cache HIT after pre-warm for ${videoId}:${key} (requested: ${formatId})`);
            return cached;
          }
        }
      } catch (_) {}
    }
  }

  // 2. Resolve via fast yt-dlp -g
  const ytdlpBin = getYtDlpPathSync();
  const formatSelector = buildFormatSelector(formatId, isAudio);

  return new Promise((resolve) => {
    const args = [
      '--cache-dir', YT_CACHE_DIR,
      ...getProxyArgs(),
      '--no-playlist',
      '--no-warnings',
      '-f', formatSelector,
      '-g',
      '--',
      url,
    ];

    console.log(`[YouTube Stream] Resolving direct stream URLs via yt-dlp -g: ${formatSelector}`);
    const proc = spawn(ytdlpBin, args);
    let stdout = '';
    let stderr = '';

    const timeout = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (_) {}
      resolve(null);
    }, 20000);

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !stdout.trim()) {
        console.warn(`[YouTube Stream] yt-dlp -g failed (code ${code}):`, stderr.slice(-200));
        return resolve(null);
      }

      const lines = stdout.trim().split('\n').map(l => l.trim()).filter(Boolean);
      let videoUrl = null;
      let audioUrl = null;

      if (isAudio) {
        audioUrl = lines[0] || null;
      } else if (lines.length >= 2) {
        videoUrl = lines[0];
        audioUrl = lines[1];
      } else if (lines.length === 1) {
        videoUrl = lines[0];
      }

      if (!videoUrl && !audioUrl) return resolve(null);

      const entry = {
        videoId,
        formatId,
        type,
        videoUrl,
        audioUrl,
        isDASH: !!(videoUrl && audioUrl),
        // Parse clen= from CDN URL so rangeStreamer can skip its HEAD probe when available.
        videoClen: videoUrl ? (parseInt(videoUrl.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10) || null) : null,
        audioClen: audioUrl ? (parseInt(audioUrl.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10) || null) : null,
      };


      if (ytStreamCache) {
        ytStreamCache.setStreamInfo(videoId, formatId, type, entry);
      }
      resolve(entry);
    });

    proc.on('error', () => {
      clearTimeout(timeout);
      resolve(null);
    });
  });
}

/**
 * Tyrrrz/YoutubeDownloader inspired Zero-Wait streaming pipeline:
 * Streams merged MP4 or transcoded MP3 directly from stdout to the HTTP response.
 * Browser download begins immediately without waiting for server disk downloads.
 */
async function streamMediaToResponse(url, formatId = null, type = 'video', res, filename, options = {}) {
  try {
    await ensureYtDlpReady();
  } catch (_) {}

  const isAudio = type === 'audio' || formatId === 'mp3_best';
  const isRangeFetchDisabled = process.env.YOUTUBE_RANGE_FETCH_ENABLED === 'false';
  const isEligibleFormat = isRangeEngineEligible(formatId, type);
  console.log(`[RangeEngine Trace] formatId: ${formatId || 'default'}, type: ${type} -> range engine eligible? ${isEligibleFormat}`);
  const isRangeFetchEnabled = !isRangeFetchDisabled && isEligibleFormat;
  const shouldRunRangeEngine = isRangeFetchEnabled || (!isRangeFetchDisabled && options && options.rangeFetch && isEligibleFormat);

  // High-performance Range Fetcher for 720p / 1080p DASH & progressive formats
  if (shouldRunRangeEngine && rangeStreamer) {
    try {
      console.log(`[YouTube Range Engine] ⚡ Launching Range-Streamer for ${formatId || 'default'} (${filename})...`);
      const streamInfo = await resolveStreamUrls(url, formatId, type);
      if (streamInfo && streamInfo.videoUrl) {
        console.log(`[RangeEngine Trace] Stream URLs resolved: videoClen=${streamInfo.videoClen}, audioClen=${streamInfo.audioClen}, isDASH=${streamInfo.isDASH}`);
        const result = await rangeStreamer.streamWithRangeMux({
          videoUrl: streamInfo.videoUrl,
          audioUrl: streamInfo.audioUrl || null,
          videoClen: streamInfo.videoClen || null,
          audioClen: streamInfo.audioClen || null,
          res,
          filename,
          contentType: 'video/mp4',
        });
        return result;
      } else {
        console.log(`[RangeEngine Trace] resolveStreamUrls returned null. Fallback triggered? YES. Reason: stream URLs could not be resolved.`);
      }
    } catch (rangeErr) {
      console.warn(`[RangeEngine Trace] Range-streamer failed. Fallback triggered? YES. Reason: ${rangeErr.message}`);
      if (res.headersSent) throw rangeErr;
    }
  }

  try {
    return await streamMediaToResponseInternal(url, formatId, type, res, filename);
  } catch (err) {
    if (res.headersSent) throw err;
    const candidates = generateFuzzyCandidates(url);
    for (const altUrl of candidates) {
      try {
        console.log(`[YouTube Stream] Retrying with candidate URL: ${altUrl}`);
        return await streamMediaToResponseInternal(altUrl, formatId, type, res, filename);
      } catch (_) {}
    }
    throw err;
  }
}

function streamMediaToResponseInternal(url, formatId = null, type = 'video', res, filename, clientAttempt = 0, useCookies = true) {
  const isAudio = type === 'audio' || formatId === 'mp3_best';
  const is4K = !isAudio && formatId && (String(formatId).includes('2160') || String(formatId).includes('4k') || String(formatId).includes('1440') || String(formatId).includes('2k'));
  const contentType = isAudio ? 'audio/mpeg' : (is4K ? 'video/x-matroska' : 'video/mp4');

  const ytdlpBin = getYtDlpPathSync();
  const ffmpegBin = getFfmpegPath();
  const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;
  const cookiesFile = useCookies ? resolveCookiesFile() : null;

  // On Linux/production, try android client FIRST for video — it uses different CDN URLs that
  // don't require PO tokens, bypassing the CDN rejection that blocks format 22 (720p
  // progressive) and DASH 720p from the default web client through WARP.
  // For audio, use default web client first because Android client excludes DASH audio (SABR).
  // Falls back to default then mweb if android also fails.
  const clientProfiles = process.platform === 'linux'
    ? (isAudio ? ['default', 'mweb'] : ['android', 'default', 'mweb'])
    : ['default', 'mweb'];
  const selectedProfile = clientProfiles[clientAttempt] || 'default';

  const formatSelector = buildFormatSelector(formatId, isAudio);

  const args = [
    '--cache-dir', YT_CACHE_DIR,
    ...getProxyArgs(),
    ...getJsRuntimeArgs(),
    ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
    '--no-playlist',
    '--no-warnings',
    '--no-mtime',
    '--no-part',
    ...(process.platform === 'win32' ? ['--windows-filenames'] : []),
    ...(selectedProfile !== 'default' ? ['--extractor-args', `youtube:player_client=${selectedProfile}`] : []),
    ...(cookiesFile && fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
    // WARP/Privoxy delivers at ~19 KB/s. A 720p file (~2.5 MB) needs ~130s to transfer.
    // Old value of 45s was cutting the download mid-transfer and causing HTTP 500.
    // 300s gives the proxy enough time for files up to ~5 MB at WARP speed.
    '--socket-timeout', '300',
    '--retries', '3',
    '--fragment-retries', '3',
    // On Linux/production the WARP proxy (127.0.0.1:8118) is a single shared tunnel.
    // Opening 8 parallel fragment connections overwhelms it → yt-dlp failure.
    // 2 fragments keeps the proxy load manageable without sacrificing reliability.
    '--concurrent-fragments', process.platform === 'linux' ? '2' : '8',
    '--buffer-size', '64K',
  ];

  if (isAudio) {
    args.push('-f', formatSelector, '-o', '-');
  } else if (is4K) {
    args.push('-f', formatSelector, '--merge-output-format', 'mkv', '-o', '-');
  } else {
    args.push(
      '-f', formatSelector,
      '--merge-output-format', 'mp4',
      '--postprocessor-args', 'ffmpeg:-movflags frag_keyframe+empty_moov+default_base_moof',
      '-o', '-'
    );
  }

  args.push('--', url);

  console.log(`[YouTube Stream] ⚡ Launching live stream (${selectedProfile}, cookies: ${!!cookiesFile}): ${url} -> [stdout] (${formatSelector})`);

  return new Promise((resolve, reject) => {
    let proc = null;
    let ffmpegProc = null;
    const activeProxy = getProxyUrl();
    const spawnEnv = {
      ...process.env,
      ...(activeProxy ? {
        http_proxy: activeProxy,
        https_proxy: activeProxy,
        HTTP_PROXY: activeProxy,
        HTTPS_PROXY: activeProxy,
        ALL_PROXY: activeProxy,
        all_proxy: activeProxy,
      } : {}),
    };
    const isWindows = process.platform === 'win32';

    // Check if pre-warmed Google Video audio URL exists for instantaneous FFmpeg streaming (<500ms TTFB)
    let directAudioUrl = null;
    if (isAudio && ytStreamCache) {
      const videoId = extractVideoId(url);
      const cached = videoId ? (ytStreamCache.getStreamInfo(videoId, formatId, 'audio') || ytStreamCache.getStreamInfo(videoId, 'mp3_best', 'audio') || ytStreamCache.getStreamInfo(videoId, 'audio', 'audio')) : null;
      if (cached && cached.audioUrl && isValidGoogleVideoUrl(cached.audioUrl) && !ytStreamCache.isExpired(cached)) {
        directAudioUrl = cached.audioUrl;
      }
    }

    if (!directAudioUrl) {
      try {
        proc = spawn(ytdlpBin, args, {
          env: spawnEnv,
          detached: !isWindows,
        });
      } catch (err) {
        return reject(err);
      }
    }

    const killProc = () => {
      if (proc && proc.exitCode === null) {
        try {
          if (!isWindows && proc.pid) {
            process.kill(-proc.pid, 'SIGKILL');
          } else {
            proc.kill('SIGKILL');
          }
        } catch (_) {
          try { proc.kill('SIGKILL'); } catch (_) {}
        }
      }
      if (ffmpegProc && ffmpegProc.exitCode === null) {
        try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
      }
    };

    let headersSent = false;
    let bytesSent = 0;
    let stderr = '';
    let finished = false;

    function sendHeadersOnce() {
      if (headersSent || res.headersSent) return;
      headersSent = true;
      const encodedFilename = encodeURIComponent(filename).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const asciiFilename = filename.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/_+/g, '_');
      try {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
          'Access-Control-Expose-Headers': 'Content-Disposition, Content-Type',
          'X-Accel-Buffering': 'no',
          'Cache-Control': 'no-cache, no-transform',
        });
      } catch (_) {
        try {
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Disposition': `attachment; filename="youtube_${Date.now()}.${isAudio ? 'mp3' : 'mp4'}"`,
            'Access-Control-Expose-Headers': 'Content-Disposition, Content-Type',
          });
        } catch (_) {}
      }
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
    }

    const finishStream = (err = null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      res.removeListener('close', onCloseHandler);
      if (err) {
        killProc();
        return reject(err);
      }
      if (headersSent && bytesSent > 0) {
        res.end();
        return resolve({ streamed: true, bytesSent });
      }
      killProc();
      reject(new Error(stderr.trim().split('\n').slice(-2).join(' ') || 'Process ended without outputting media bytes'));
    };

    if (isAudio) {
      // Pipe raw audio into FFmpeg transcoder to produce genuine MPEG Layer III MP3 at 320kbps
      // -probesize 32K and -analyzeduration 100K eliminate the default 5MB probing delay,
      // starting MP3 encoding and client header dispatch in <500ms.
      const ffmpegArgs = [
        '-loglevel', 'error',
        ...(directAudioUrl && activeProxy ? ['-http_proxy', activeProxy] : []),
        '-probesize', '32768',
        '-analyzeduration', '100000',
        '-i', directAudioUrl ? directAudioUrl : 'pipe:0',
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', '320k',
        '-id3v2_version', '3',
        '-f', 'mp3',
        'pipe:1',
      ];
      try {
        ffmpegProc = spawn(ffmpegBin, ffmpegArgs);
      } catch (fErr) {
        killProc();
        return reject(fErr);
      }

      if (!directAudioUrl && proc) {
        ffmpegProc.stdin.on('error', () => {});
        proc.stdout.on('error', () => {});
        proc.stdout.pipe(ffmpegProc.stdin);
        proc.stdout.on('end', () => {
          try { ffmpegProc.stdin.end(); } catch (_) {}
        });
      }

      ffmpegProc.stderr.on('data', (d) => {
        stderr += d.toString();
      });

      ffmpegProc.stdout.on('data', (chunk) => {
        sendHeadersOnce();
        bytesSent += chunk.length;
        const canContinue = res.write(chunk);
        if (!canContinue && ffmpegProc && ffmpegProc.stdout && typeof ffmpegProc.stdout.pause === 'function') {
          ffmpegProc.stdout.pause();
          res.once('drain', () => {
            if (ffmpegProc && ffmpegProc.stdout && typeof ffmpegProc.stdout.resume === 'function') {
              ffmpegProc.stdout.resume();
            }
          });
        }
      });

      ffmpegProc.on('error', (err) => {
        console.warn('[YouTube Stream] FFmpeg spawn error:', err.message);
        if (!headersSent) finishStream(err);
      });

      ffmpegProc.on('close', (fCode) => {
        console.log(`[YouTube Stream] FFmpeg MP3 process completed (code: ${fCode}, bytesSent: ${bytesSent})`);
        if (headersSent && bytesSent > 0) {
          finishStream();
        } else if (!headersSent) {
          finishStream(new Error(stderr.trim().split('\n').slice(-2).join(' ') || 'FFmpeg MP3 transcode failed'));
        }
      });
    } else {
      // High performance live video streaming: pipe chunks directly into res as soon as yt-dlp produces them
      proc.stdout.on('data', (chunk) => {
        sendHeadersOnce();
        bytesSent += chunk.length;
        const canContinue = res.write(chunk);
        if (!canContinue && proc && proc.stdout && typeof proc.stdout.pause === 'function') {
          proc.stdout.pause();
          res.once('drain', () => {
            if (proc && proc.stdout && typeof proc.stdout.resume === 'function') {
              proc.stdout.resume();
            }
          });
        }
      });
    }

    if (proc) {
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });
    }

    // Cleanup process immediately if user aborts or browser closes download
    const onCloseHandler = () => {
      if ((proc && proc.exitCode === null) || (ffmpegProc && ffmpegProc.exitCode === null)) {
        console.log('[YouTube Stream] Connection closed by client, terminating process group.');
        killProc();
      }
    };
    res.on('close', onCloseHandler);

    const timeout = setTimeout(() => {
      if (bytesSent === 0 && ((proc && proc.exitCode === null) || (ffmpegProc && ffmpegProc.exitCode === null))) {
        console.warn('[YouTube Stream] Timeout waiting for first data chunk.');
        killProc();
        finishStream(new Error('Streaming timed out before data could be transferred.'));
      }
    }, 120000);

    if (proc) {
      proc.on('error', (err) => {
        clearTimeout(timeout);
        res.removeListener('close', onCloseHandler);
        console.warn('[YouTube Stream] Spawn error:', err.message);
        if (!headersSent) finishStream(err);
      });

      proc.on('close', async (code) => {
        console.log(`[YouTube Stream] Process completed (code: ${code}, bytesSent: ${bytesSent})`);

        if (code !== 0 && !headersSent) {
          killProc();
          clearTimeout(timeout);
          res.removeListener('close', onCloseHandler);
          const errLower = (stderr || '').toLowerCase();
          if (errLower.includes('bot') || errLower.includes('sign in')) {
            console.log('[YouTube Stream] Bot challenge encountered during stream. Rotating WARP IP and retrying...');
            await rotateWarpIp();
            try {
              const retryRotated = await streamMediaToResponseInternal(url, formatId, type, res, filename, clientAttempt, false);
              return resolve(retryRotated);
            } catch (_) {}
          }

          // If cookies caused an issue, retry once without cookies
          if (useCookies && cookiesFile) {
            console.log('[YouTube Stream] Stream failed with cookies, retrying without cookies...');
            try {
              const noCookieRes = await streamMediaToResponseInternal(url, formatId, type, res, filename, clientAttempt, false);
              return resolve(noCookieRes);
            } catch (_) {}
          }

          // Retry with next client profile if not sent yet
          if (clientAttempt < clientProfiles.length - 1) {
            console.log(`[YouTube Stream] Retrying stream with client profile: ${clientProfiles[clientAttempt + 1]}`);
            try {
              const retryRes = await streamMediaToResponseInternal(url, formatId, type, res, filename, clientAttempt + 1, useCookies);
              return resolve(retryRes);
            } catch (_) {}
          }

          const errSnippet = stderr.trim().split('\n').slice(-2).join(' ') || 'Download stream process failed';
          return reject(new Error(errSnippet));
        }

        if (!isAudio) {
          finishStream();
        }
      });
    }
  });
}

function fallbackStreamYtdlCore(url, isAudio, res, filename) {
  if (!ytdlCore) return false;
  try {
    console.log('[YouTube Stream] Attempting ytdlCore live stream fallback...');
    const stream = ytdlCore(url, {
      quality: isAudio ? 'highestaudio' : 'highest',
      filter: isAudio ? 'audioonly' : 'videoandaudio',
    });

    const contentType = isAudio ? 'audio/mpeg' : 'video/mp4';
    const encodedFilename = encodeURIComponent(filename);
    const asciiFilename = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
      'Access-Control-Expose-Headers': 'Content-Disposition, Content-Type',
      'X-Accel-Buffering': 'no',
    });

    stream.pipe(res);
    return true;
  } catch (err) {
    console.warn('[YouTube Stream] ytdlCore stream fallback error:', err.message);
    return false;
  }
}

/**
 * Enhanced full metadata resolver (untruncated description, verified tags, channelId, upload date)
 */
async function getFullVideoMetadata(rawUrl) {
  const url = canonicalizeYouTubeUrl(rawUrl);
  if (!isSafeUrl(url) || !isYouTubeUrl(url)) {
    return { success: false, error: 'Invalid or restricted YouTube URL' };
  }

  const videoId = extractVideoId(url);
  const cacheKey = (videoId || url) + '_full_meta';
  if (ytInfoCache) {
    const cached = ytInfoCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }

  // Fast Path 1: Extract from public watch page HTML via proxied fetch (<500ms)
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const html = await fetchHtmlWithProxy(watchUrl, 4000);
    const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*({.+?});(?:var|\n|<\/script>)/s);
    if (playerMatch) {
      const pData = JSON.parse(playerMatch[1]);
      const vDetails = pData.videoDetails || {};
      const mFormat = pData.microformat?.playerMicroformatRenderer || {};
      const tags = Array.isArray(vDetails.keywords) ? vDetails.keywords : [];
      const metaResult = {
        success: true,
        id: videoId,
        title: vDetails.title || mFormat.title?.simpleText || 'YouTube Video',
        description: vDetails.shortDescription || mFormat.description?.simpleText || '',
        fullDescription: vDetails.shortDescription || mFormat.description?.simpleText || '',
        duration: parseInt(vDetails.lengthSeconds || '0', 10),
        durationFormatted: formatDuration(parseInt(vDetails.lengthSeconds || '0', 10)),
        thumbnail: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
        channel: vDetails.author || mFormat.ownerChannelName || 'YouTube Creator',
        channelId: vDetails.channelId || mFormat.externalChannelId || null,
        channelUrl: vDetails.channelId ? `https://www.youtube.com/channel/${vDetails.channelId}` : (mFormat.ownerProfileUrl || ''),
        viewCount: parseInt(vDetails.viewCount || '0', 10),
        likeCount: null,
        uploadDate: mFormat.publishDate || mFormat.uploadDate || '',
        categories: mFormat.category ? [mFormat.category] : [],
        tags,
        webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };
      if (ytInfoCache) ytInfoCache.set(cacheKey, metaResult, 900);
      return metaResult;
    }
  } catch (e) {
    // Fast Path 1 failed (e.g. proxy timeout or player response blocked) -> fall back to yt-dlp
  }

  // Fast Path 2 / Fallback: Run yt-dlp extraction
  const dlResult = await fetchVideoInfoInternal(url);
  if (dlResult && dlResult.success) {
    if (ytInfoCache) ytInfoCache.set(cacheKey, dlResult, 900);
    return dlResult;
  }

  // Fast Path 3 fallback: oEmbed if available
  const oembed = await fetchFastOEmbedInfo(url);
  if (oembed) {
    const oembedResult = {
      success: true,
      id: videoId,
      title: oembed.title,
      description: '',
      fullDescription: '',
      duration: 0,
      durationFormatted: 'Full Video',
      thumbnail: oembed.thumbnail,
      channel: oembed.uploader,
      channelId: null,
      channelUrl: oembed.uploaderUrl,
      viewCount: 0,
      likeCount: null,
      uploadDate: '',
      categories: [],
      tags: [],
      webpageUrl: oembed.webpageUrl,
    };
    if (ytInfoCache) ytInfoCache.set(cacheKey, oembedResult, 900);
    return oembedResult;
  }

  return { success: false, error: dlResult?.error || 'Could not retrieve video details' };
}

/**
 * Resolves canonical 24-character YouTube Channel ID (UC...) from handle, URL, or video
 */
async function resolveChannelId(input) {
  if (!input || typeof input !== 'string') {
    return { success: false, error: 'Valid channel handle, URL, or video link is required' };
  }
  const clean = input.trim().replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '');

  // 1. Direct 24-character channel ID pattern (UC...)
  const directMatch = clean.match(/\b(UC[\w-]{22})\b/);
  if (directMatch) {
    const id = directMatch[1];
    return {
      success: true,
      channelId: id,
      channelUrl: `https://www.youtube.com/channel/${id}`,
      handle: null,
    };
  }

  // 2. Video URL / ID check
  if (isYouTubeUrl(clean)) {
    const videoId = extractVideoId(clean);
    if (videoId) {
      const meta = await getFullVideoMetadata(clean);
      if (meta && meta.success) {
        if (meta.channelId) {
          return {
            success: true,
            channelId: meta.channelId,
            channelUrl: meta.channelUrl || `https://www.youtube.com/channel/${meta.channelId}`,
            handle: null,
            channelTitle: meta.channel || null,
          };
        }
        // If channelId missing from metadata (e.g. oEmbed fallback), try resolving from channelUrl
        if (meta.channelUrl) {
          const directChannelId = meta.channelUrl.match(/\b(UC[\w-]{22})\b/);
          if (directChannelId) {
            return {
              success: true,
              channelId: directChannelId[1],
              channelUrl: `https://www.youtube.com/channel/${directChannelId[1]}`,
              handle: null,
              channelTitle: meta.channel || null,
            };
          }
          if (isSafeUrl(meta.channelUrl) && isYouTubeUrl(meta.channelUrl)) {
            const pageRes = await resolveChannelPageId(meta.channelUrl);
            if (pageRes && pageRes.success) {
              return {
                ...pageRes,
                channelTitle: pageRes.channelTitle || meta.channel || null,
              };
            }
          }
        }
      }
    }
  }

  // 3. Channel handle / custom URL / channel URL
  return await resolveChannelPageId(clean);
}

/**
 * Helper to fetch a channel page with proxy and extract canonical channel ID
 */
async function resolveChannelPageId(input) {
  let targetUrl = input;
  if (/^@?[\w.-]{3,30}$/.test(input)) {
    const handle = input.startsWith('@') ? input : `@${input}`;
    targetUrl = `https://www.youtube.com/${handle}`;
  } else if (!input.startsWith('http://') && !input.startsWith('https://')) {
    targetUrl = `https://${input}`;
  }

  if (!isSafeUrl(targetUrl)) {
    return { success: false, error: 'Invalid or restricted URL format' };
  }

  try {
    const parsed = new URL(targetUrl);
    if (!parsed.hostname.includes('youtube.com') && !parsed.hostname.includes('youtu.be')) {
      return { success: false, error: 'Please enter a valid YouTube channel or video link' };
    }

    const html = await fetchHtmlWithProxy(targetUrl, 4000);
    const canonicalMatch = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/);
    const metaMatch = html.match(/itemprop="identifier" content="(UC[\w-]{22})"/);
    const ogMatch = html.match(/property="og:url" content="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/);
    const channelId = canonicalMatch?.[1] || metaMatch?.[1] || ogMatch?.[1] || null;

    const titleMatch = html.match(/<meta property="og:title" content="([^"]+)"/);
    const handleMatch = targetUrl.match(/(@[\w.-]+)/);

    if (channelId) {
      return {
        success: true,
        channelId,
        channelUrl: `https://www.youtube.com/channel/${channelId}`,
        handle: handleMatch ? handleMatch[1] : null,
        channelTitle: titleMatch ? titleMatch[1] : null,
      };
    }
  } catch (err) {
    console.warn('[YouTube Channel ID] Proxied lookup failed:', err.message);
  }

  return {
    success: false,
    error: 'Could not resolve channel ID. Please ensure the channel exists and is public.',
  };
}

module.exports = {
  getVideoInfo,
  getFullVideoMetadata,
  resolveChannelId,
  downloadToTempFile,
  streamMediaToResponse,
  fallbackStreamYtdlCore,
  buildFormatSelector,
  buildMediaVaultFilename,
  isYouTubeUrl,
  extractVideoId,
  canonicalizeYouTubeUrl,
  cleanInputString,
  sanitizeFilename,
  resolveStreamUrls,
  ytStreamCache,
  rangeStreamer,
  resolveCookiesFile,
  getProxyArgs,
  isRangeEngineEligible,
  isValidGoogleVideoUrl,
  isValidStreamEntry,
  extractQualities,
  warmStreamCacheFromFormats,
  rotateWarpIp,
};
