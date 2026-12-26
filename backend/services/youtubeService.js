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
const { planFormats, choosePlan, directLength, isValidGoogleVideoUrl } = require('../utils/youtubeFormats');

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
  // Keep metadata and transfer requests on the same configured network path.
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
 * Fetch creator metadata using the configured HTTP proxy.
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
    if (qStr.includes('4320') || qStr.includes('8k')) qTag = '8K';
    else if (qStr.includes('2160') || qStr.includes('4k')) qTag = '4K';
    else if (qStr.includes('1440') || qStr.includes('2k')) qTag = '2K';
    else qTag = qStr.match(/\d{2,5}p/)?.[0] || 'HD';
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
    const info = await ytdlCore.getInfo(url, { requestOptions: { signal: AbortSignal.timeout(12000) } });
    const d = info.videoDetails;
    return {
      id:d.videoId, title:d.title, description:d.description, duration:Number(d.lengthSeconds),
      is_live:d.isLiveContent, thumbnails:d.thumbnails, uploader:d.author?.name,
      uploader_url:d.author?.channel_url, view_count:Number(d.viewCount), upload_date:d.uploadDate,
      formats:(info.formats || []).map(f => ({
        format_id:String(f.itag), width:f.width, height:f.height, fps:f.fps,
        vcodec:f.hasVideo ? f.videoCodec || 'video' : 'none',
        acodec:f.hasAudio ? f.audioCodec || 'audio' : 'none',
        ext:f.container, filesize:Number(f.contentLength), url:f.url, abr:f.audioBitrate,
        has_drm:!!f.drmFamilies?.length, format_note:f.qualityLabel,
      })),
    };
  } catch { return null; }
}

function cleanInputString(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '')
    .trim();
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
      durationStr: '',
      viewCount: null,
      thumbnail,
      webpageUrl: canonical,
      resolvedUrl: canonical,
    };
  } catch { return null; }
}

const infoLookups = new Map();

// A thumbnail lookup cannot tell us which streams exist. Share one extraction
// across equivalent watch, short and mobile URLs and reuse it on download.
async function catalog(rawUrl) {
  const url = canonicalizeYouTubeUrl(rawUrl);
  if (!isSafeUrl(url) || !isYouTubeUrl(url)) {
    return {result:{success:false, code:400, error:'Invalid or restricted YouTube URL'}};
  }
  const key = 'formats:' + url;
  const cached = ytInfoCache?.get(key);
  if (cached) return cached;
  if (!infoLookups.has(key)) {
    const request = inspectVideo(url).then(entry => {
      if (entry.result.success) ytInfoCache?.set(key, entry, 175);
      return entry;
    }).finally(() => infoLookups.delete(key));
    infoLookups.set(key, request);
  }
  return infoLookups.get(key);
}

async function getVideoInfo(url) {
  return (await catalog(url)).result;
}

function extractorArgs() {
  const ffmpeg = getFfmpegPath();
  const cookies = resolveCookiesFile();
  return [
    '--cache-dir', YT_CACHE_DIR, ...getProxyArgs(), '--no-playlist', '--no-warnings',
    ...getJsRuntimeArgs(),
    ...(path.isAbsolute(ffmpeg) && fs.existsSync(ffmpeg) ? ['--ffmpeg-location', path.dirname(ffmpeg)] : []),
    ...(cookies && fs.existsSync(cookies) ? ['--cookies', cookies] : []),
    '--socket-timeout', '15', '--extractor-retries', '1',
  ];
}

function readMetadata(url) {
  return new Promise((resolve, reject) => {
    const proc = spawn(getYtDlpPathSync(), [...extractorArgs(), '--dump-single-json', '--', url],
      {stdio:['ignore','pipe','pipe']});
    let output = '', errors = '', timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGKILL');
    }, 35000);
    proc.stdout.setEncoding('utf8').on('data', data => { output += data; });
    proc.stderr.setEncoding('utf8').on('data', data => { errors = (errors + data).slice(-4096); });
    proc.on('error', reject);
    proc.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('timeout'));
      if (code !== 0) return reject(new Error(errors || 'Lookup failed'));
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
  });
}

async function inspectVideo(url) {
  const fail = (code, error) => ({result:{success:false, code, error}});
  let data;
  try {
    data = await readMetadata(url);
  } catch (err) {
    if (/private|sign.in|consent|members.only|restricted|DRM/i.test(err.message))
      return fail(403, 'YouTube has restricted access to this video. Try a public video.');
    if (/unavailable|removed|copyright/i.test(err.message))
      return fail(404, 'This video is unavailable. Check the link or try another video.');
    if (/timeout|timed out/i.test(err.message))
      return fail(504, 'YouTube took too long to respond. Please try again.');
    if (err.code === 'ENOENT' || err instanceof SyntaxError) data = await getInfoViaYtdlCore(url);
    if (!data) return fail(502, 'Could not check the available formats. Please try again shortly.');
  }
  if (!data || !Array.isArray(data.formats)) return fail(502, 'Could not read available formats.');
  if (data.is_live || ['is_live','is_upcoming','post_live'].includes(data.live_status))
    return fail(422, 'This stream is not ready to download. Try again when the recording is available.');
  if (data.has_drm || ['private','subscriber_only','premium_only','needs_auth'].includes(data.availability))
    return fail(403, 'This video is restricted.');
  const id = extractVideoId(url);
  if (!data.id || (id && data.id !== id)) return fail(502, 'Could not verify this video.');
  // Clips must retain their time window. A raw CDN URL would return the full video.
  const plans = planFormats(data.formats || [], {allowDirect: !!id});
  if (!plans.length) return fail(422, 'No downloadable formats are available for this video.');
  if (id) cachePlans(id, plans);
  const result = {
    success:true, id:data.id, title:data.title || 'YouTube Video',
    description: (data.description || '').slice(0, 300), fullDescription:data.description || '',
    duration:data.duration || 0, durationFormatted:formatDuration(data.duration),
    thumbnail:data.thumbnail || data.thumbnails?.at(-1)?.url || '',
    channel:data.uploader || data.channel || 'Unknown Creator',
    channelId:data.channel_id || data.uploader_id || null, channelUrl:data.uploader_url || data.channel_url || '',
    viewCount:data.view_count || 0, likeCount:data.like_count || null, uploadDate:data.upload_date || '',
    categories:data.categories || [], tags:data.tags || [], webpageUrl:url, qualities:plans.map(p => p.quality),
  };
  // Only the short-lived stream cache holds signed URLs. No URLs in the JSON response.
  return { result, plans:plans.map(({quality, selector, video}) =>
    ({quality, selector, videoId:video ? String(video.format_id) : null})) };
}

function cachePlans(id, plans, aliases = false) {
  const cached = new Set();
  for (const {quality:q, video, audio} of plans) {
    if (!q.rangeEligible) continue;
    const keys = [];
    if (!cached.has(q.formatId)) keys.push(q.formatId);
    cached.add(q.formatId);
    if (aliases && video) keys.push(video.format_id, video.format_id + '+bestaudio');
    for (const key of keys) {
      ytStreamCache.setStreamInfo(id, key, q.type, {
        videoUrl:video?.url, audioUrl:audio?.url,
        videoItag:video && String(video.format_id), audioItag:audio && String(audio.format_id),
        videoClen:directLength(video), audioClen:directLength(audio),
      });
    }
  }
}

function warmStreamCacheFromFormats(id, formats) {
  cachePlans(id, planFormats(formats, {includeVariants:true}), true);
}

// Legacy callers pass metadata without URLs and expect an itag-based identifier.
function extractQualities(formats) {
  return planFormats(formats, {metadataOnly:true}).map(({quality, video, audio}) =>
    video ? {...quality, label:quality.formatId, formatId:String(video.format_id) + (audio ? '+bestaudio' : '')} : quality);
}

async function resolveDownload(url, formatId, type) {
  const {result, plans} = await catalog(url);
  if (!result.success) throw Object.assign(new Error(result.error), {status:result.code});
  const selected = choosePlan(plans, formatId, type);
  if (!selected) throw Object.assign(new Error('That quality is unavailable. Refresh the formats and choose another.'), {status:422});
  const {quality:q} = selected;
  const stream = q.rangeEligible && ytStreamCache.getStreamInfo(result.id, q.formatId, q.type);
  return {...selected, stream, title:result.title};
}

function invalidateVideo(url) {
  const canonical = canonicalizeYouTubeUrl(url);
  ytInfoCache?.del('formats:' + canonical);
  ytStreamCache.invalidate(extractVideoId(canonical));
}

async function streamMediaToResponse(plan, res, filename) {
  const {quality, stream} = plan;
  if (!stream || process.env.YOUTUBE_RANGE_FETCH_ENABLED === 'false') return false;
  const audioOnly = quality.type === 'audio';
  if (audioOnly ? !isValidGoogleVideoUrl(stream.audioUrl) : !isValidStreamEntry(stream)) return false;
  await rangeStreamer.streamWithRangeMux({
    ...stream, res, filename, audioOnly, progressive:quality.isProgressive,
    contentType:audioOnly ? 'audio/mpeg' : quality.ext === 'mkv' ? 'video/x-matroska' : 'video/mp4',
  });
  return true;
}

// Non-range manifests and failures before the first byte use the exact same
// extractor IDs. Never redirect a user to a lower tier or rename other codecs.
const MAX_DISK_DOWNLOAD_JOBS = 2;
let activeDiskDownloads = 0;

async function downloadToTempFile(url, {quality, selector}, signal) {
  if (activeDiskDownloads >= MAX_DISK_DOWNLOAD_JOBS) {
    throw Object.assign(new Error('Server busy. Please retry shortly.'), {status:503});
  }
  const tempId = crypto.randomBytes(8).toString('hex');
  const base = path.join(TEMP_DIR, 'mv_' + tempId);
  const cleanup = () => cleanupTempFiles(tempId);
  const filePath = base + '.' + quality.ext;
  activeDiskDownloads++;
  try {
    const args = [
      ...extractorArgs(), '--no-progress', '--no-mtime', '--retries', '2',
      '--fragment-retries', '2', '--abort-on-unavailable-fragments', '--concurrent-fragments', '2',
      '-o', base + '.%(ext)s', '-f', selector,
      ...(quality.type === 'audio'
        ? ['-x','--audio-format','mp3','--audio-quality','320K']
        : ['--merge-output-format',quality.ext,'--remux-video',quality.ext]),
      '--', url,
    ];
    await new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const group = process.platform !== 'win32';
      const proc = spawn(getYtDlpPathSync(), args, {stdio:'ignore', detached:group});
      const stop = () => {
        if (!proc.pid || proc.exitCode !== null) return;
        try { group ? process.kill(-proc.pid, 'SIGKILL') : proc.kill('SIGKILL'); } catch {}
      };
      const timer = setTimeout(stop, 600000);
      signal?.addEventListener('abort', stop, {once:true});
      proc.once('error', reject);
      proc.once('close', code => {
        signal?.removeEventListener('abort', stop);
        clearTimeout(timer);
        if (code !== 0 || signal?.aborted) return reject(new Error('Could not complete selected format.'));
        resolve();
      });
    });
    const {size} = await fs.promises.stat(filePath);
    if (!size) throw new Error('Empty media file.');
    return {filePath, size, cleanup};
  } catch (error) {
    cleanup();
    throw error;
  } finally {
    activeDiskDownloads--;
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

// Compatibility selectors for older integrations. Downloads use verified IDs.
function buildFormatSelector(formatId, isAudio) {
  if (isAudio) return 'bestaudio[ext=m4a]/bestaudio/140/251';
  const height = /^(\d{3,4})p(?:_instant)?$/.exec(formatId)?.[1];
  if (!height) return null;
  const direct = height === '720' ? '22/' : height === '360' ? '18/' : '';
  return `${direct}bestvideo[height=${height}]+bestaudio/best[height=${height}]`;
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

function isRangeEngineEligible(formatId, type = 'video') {
  if (type !== 'video' || typeof formatId !== 'string') return false;
  const id = formatId.trim().toLowerCase();
  return /^(?:144|240|360|480|720|1080|1440|2160|4320)p?(?:_instant)?$/.test(id) ||
    SUPPORTED_RANGE_VIDEO_ITAGS.has(id.split('+')[0]);
}

function isValidStreamEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (!isValidGoogleVideoUrl(entry.videoUrl)) return false;
  if (entry.audioUrl && !isValidGoogleVideoUrl(entry.audioUrl)) return false;
  if (ytStreamCache && ytStreamCache.isExpired(entry)) return false;
  return true;
}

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
  const dlResult = await getVideoInfo(url);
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
  resolveDownload,
  invalidateVideo,
  buildFormatSelector,
  buildMediaVaultFilename,
  isYouTubeUrl,
  extractVideoId,
  canonicalizeYouTubeUrl,
  cleanInputString,
  sanitizeFilename,
  ytStreamCache,
  rangeStreamer,
  resolveCookiesFile,
  getProxyArgs,
  isRangeEngineEligible,
  isValidGoogleVideoUrl,
  isValidStreamEntry,
  extractQualities,
  warmStreamCacheFromFormats,
};
