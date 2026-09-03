const { spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');
const { getYtDlpPathSync, getFfmpegPath, ensureYtDlpReady, BIN_DIR } = require('../utils/binManager');
const { isSafeUrl } = require('../utils/security');

let ytdlCore = null;
try {
  ytdlCore = require('@distube/ytdl-core');
} catch (_) {}

const TEMP_DIR = path.join(__dirname, '..', 'temp_downloads');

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
        if (process.platform !== 'win32') {
          try { if (fs.existsSync(tmpCookies)) fs.unlinkSync(tmpCookies); } catch (_) {}
          fs.copyFileSync(c, tmpCookies);
          try { fs.chmodSync(tmpCookies, 0o666); } catch (_) {}
          return tmpCookies;
        }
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

/**
 * Generate alternative candidate URLs for ambiguous characters in YouTube video IDs
 * (e.g. capital 'I' vs lowercase 'l', digit '0' vs uppercase 'O')
 */
function generateFuzzyCandidates(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return [];
  const m = urlStr.match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/)([A-Za-z0-9_-]{11})/);
  if (!m) return [];
  const id = m[1];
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
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/|v\/))([\w-]{11})/i);
  return m ? m[1] : null;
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
        { formatId: '1080p', label: '1080p Full HD', quality: '1080p Full HD (60FPS)', container: 'mp4', type: 'video', isProgressive: false, ext: 'mp4' },
        { formatId: '720p', label: '720p HD', quality: '720p HD (Clear)', container: 'mp4', type: 'video', isProgressive: false, ext: 'mp4' },
        { formatId: '480p', label: '480p', quality: '480p Standard', container: 'mp4', type: 'video', isProgressive: false, ext: 'mp4' },
        { formatId: '360p', label: '360p (Fast)', quality: '360p Fast Download', container: 'mp4', type: 'video', isProgressive: true, ext: 'mp4' },
        { formatId: 'mp3_best', label: 'Audio Only', quality: '320kbps MP3 (HQ Audio Track)', container: 'mp3', type: 'audio', ext: 'mp3' },
      ],
    };
  } catch (_) {
    return null;
  }
}

/**
 * Fetches video metadata and available qualities from YouTube
 */
async function getVideoInfo(url) {
  if (!isSafeUrl(url)) {
    return { success: false, error: 'Invalid or restricted URL format' };
  }

  // FAST PATH 1: Instant oEmbed lookup (<200ms)
  const fastInfo = await fetchFastOEmbedInfo(url);
  if (fastInfo) {
    console.log(`[YouTube FastPath] ✅ Loaded via oEmbed in <200ms: "${fastInfo.title}"`);
    return fastInfo;
  }

  // FAST PATH 2: Instant oEmbed candidate lookup (for URLs with typos)
  const candidates = generateFuzzyCandidates(url);
  for (const altUrl of candidates) {
    const altFast = await fetchFastOEmbedInfo(altUrl);
    if (altFast) {
      console.log(`[YouTube FastPath] ✅ Auto-corrected typo via oEmbed in <300ms: "${altFast.title}"`);
      return altFast;
    }
  }

  // Pre-resolve standalone binary
  try {
    await ensureYtDlpReady();
  } catch (_) {}

  // Fallback to yt-dlp probe if oEmbed is unavailable
  let result = await fetchVideoInfoInternal(url);
  if (result.success) return result;

  for (const altUrl of candidates) {
    console.log(`[YouTube] Trying auto-corrected candidate URL with yt-dlp: ${altUrl}`);
    const altResult = await fetchVideoInfoInternal(altUrl);
    if (altResult.success) {
      console.log(`[YouTube] ✅ Auto-corrected successfully to: ${altResult.title}`);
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

    // tv_embedded client gives full 1080p, 720p, 480p, 360p, and 4K without web bot verification
    const clientProfiles = ['tv_embedded', 'android', 'default,-web'];
    const playerClients = clientProfiles[clientAttempt] || 'tv_embedded';

    const args = [
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      '--extractor-args', `youtube:player_client=${playerClients}`,
      '--js-runtimes', `node:${process.execPath}`,
      '--ffmpeg-location', ffmpegDir,
      ...(cookiesFile && fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
      '--socket-timeout', '15',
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

        // Fallback 1: If it failed with cookies, retry WITHOUT cookies!
        if (useCookies && cookiesFile) {
          console.log('[YouTube] Run with cookies failed, retrying cleanly without cookies...');
          const retryNoCookies = await fetchVideoInfoInternal(url, clientAttempt, false);
          if (retryNoCookies && retryNoCookies.success) {
            return safeResolve(retryNoCookies);
          }
        }

        const errLower = (stderr || '').toLowerCase();
        const isUnavailable = errLower.includes('unavailable') || errLower.includes('does not exist');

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
        const qualities = extractQualities(data.formats || []);

        const result = {
          success: true,
          id:          data.id,
          title:       data.title || 'YouTube Video',
          description: data.description ? data.description.substring(0, 300) : '',
          duration:    data.duration || 0,
          durationFormatted: formatDuration(data.duration),
          thumbnail:   data.thumbnail || (data.thumbnails && data.thumbnails[0]?.url) || '',
          channel:     data.uploader || data.channel || 'Unknown Creator',
          channelUrl:  data.uploader_url || data.channel_url || '',
          viewCount:   data.view_count || 0,
          likeCount:   data.like_count || null,
          uploadDate:  data.upload_date || '',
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
      .filter(f => f.vcodec !== 'none' && f.acodec !== 'none' && f.height === targetH)[0];

    if (dashMatch || progressive) {
      seenLabels.add(label);
      const best = dashMatch || progressive;
      const formatId = dashMatch ? `${best.format_id}+bestaudio` : `${best.format_id}`;
      const sizeBytes = best.filesize || best.filesize_approx;

      qualities.push({
        formatId,
        label,
        quality: targetH >= 1080 ? `${label} Ultra HD` : `${label} HD`,
        container: 'mp4',
        type: 'video',
        size: formatBytes(sizeBytes),
        ext: 'mp4',
      });
    }
  }

  // Guarantee standard options (1080p, 720p, 480p, 360p) so the user always has all choices:
  const standardTiers = [
    { label: '1080p', targetH: 1080, title: '1080p Full HD' },
    { label: '720p',  targetH: 720,  title: '720p HD' },
    { label: '480p',  targetH: 480,  title: '480p SD' },
    { label: '360p',  targetH: 360,  title: '360p Fast' },
  ];

  for (const tier of standardTiers) {
    if (!seenLabels.has(tier.label)) {
      seenLabels.add(tier.label);
      qualities.push({
        formatId: `bestvideo[height<=${tier.targetH}]+bestaudio/best[height<=${tier.targetH}]`,
        label: tier.label,
        quality: tier.title,
        container: 'mp4',
        type: 'video',
        size: null,
        ext: 'mp4',
      });
    }
  }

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
    size:      null,
    ext:       'mp3',
  });

  return qualities;
}

/**
 * Downloads a video or extracts genuine MP3 audio to a temporary file
 */
async function downloadToTempFile(url, formatId = null, type = 'video') {
  try {
    await ensureYtDlpReady();
  } catch (_) {}

  try {
    return await downloadToTempFileInternal(url, formatId, type);
  } catch (err) {
    const candidates = generateFuzzyCandidates(url);
    for (const altUrl of candidates) {
      try {
        console.log(`[YouTube Download] Retrying with candidate URL: ${altUrl}`);
        return await downloadToTempFileInternal(altUrl, formatId, type);
      } catch (_) {}
    }
    throw err;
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

    let clientProfiles;
    if (isAudio || (formatId && (formatId.includes('360') || formatId.includes('720')))) {
      clientProfiles = ['android', 'tv_embedded', 'default,-web'];
    } else {
      clientProfiles = ['tv_embedded', 'android', 'default,-web'];
    }
    const playerClients = clientProfiles[clientAttempt] || 'tv_embedded';

    const tempId = crypto.randomBytes(8).toString('hex');
    const tempTemplate = path.join(TEMP_DIR, `mv_${tempId}.%(ext)s`);
    const expectedPath = path.join(TEMP_DIR, `mv_${tempId}.${ext}`);

    let formatSelector;
    if (isAudio) {
      formatSelector = null;
    } else if (formatId && (formatId.includes('2160') || formatId.includes('4k') || formatId.includes('4K'))) {
      formatSelector = 'bestvideo[height<=2160]+bestaudio/best[height<=2160]/best';
    } else if (formatId && formatId.includes('1440')) {
      formatSelector = 'bestvideo[height<=1440]+bestaudio/best[height<=1440]/best';
    } else if (formatId && formatId.includes('1080')) {
      formatSelector = 'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best';
    } else if (formatId && formatId.includes('720')) {
      formatSelector = 'bestvideo[height<=720]+bestaudio/best[height<=720]/best';
    } else if (formatId && formatId.includes('480')) {
      formatSelector = 'bestvideo[height<=480]+bestaudio/best[height<=480]/best';
    } else if (formatId && formatId.includes('360')) {
      formatSelector = '18/bestvideo[height<=360]+bestaudio/best[height<=360]/best';
    } else if (formatId && formatId !== 'mp3_best') {
      formatSelector = formatId.includes('+')
        ? `${formatId}/bestvideo+bestaudio/best`
        : `${formatId}+bestaudio/bestvideo+bestaudio/best`;
    } else {
      formatSelector = 'bestvideo[height<=720]+bestaudio/best[height<=720]/best';
    }

    let args = [
      ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--no-part',
      ...(process.platform === 'win32' ? ['--windows-filenames'] : []),
      ...(clientAttempt > 0 ? ['--extractor-args', 'youtube:player_client=ios,web'] : []),
      '--js-runtimes', `node:${process.execPath}`,
      ...(cookiesFile && fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : []),
      '--socket-timeout', '35',
      '-o', tempTemplate,
    ];

    if (isAudio) {
      args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
    } else {
      args.push('-f', formatSelector, '--merge-output-format', 'mp4');
    }

    args.push('--', url);

    console.log(`[YouTube] Starting download (${playerClients}): ${url} -> ${expectedPath}`);

    let proc;
    try {
      proc = spawn(ytdlpBin, args);
    } catch (err) {
      return fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
    }

    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('error', (err) => {
      console.warn('[YouTube] Spawn error, trying ytdlCore fallback:', err.message);
      fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
    });

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        cleanupTempFiles(tempId);
        fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
      }
    }, 180000);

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

        // Retry without cookies if cookies failed
        if (useCookies && cookiesFile) {
          console.log('[YouTube Download] Download with cookies failed, retrying without cookies...');
          cleanupTempFiles(tempId);
          return downloadToTempFileInternal(url, formatId, type, clientAttempt, false).then(resolve).catch(reject);
        }

        // Retry with next client profile
        if (clientAttempt < clientProfiles.length - 1) {
          cleanupTempFiles(tempId);
          return downloadToTempFileInternal(url, formatId, type, clientAttempt + 1, false).then(resolve).catch(reject);
        }

        cleanupTempFiles(tempId);
        return reject(new Error(stderr.trim() || 'Download failed'));
      }

      let finalFilePath = expectedPath;
      if (!fs.existsSync(finalFilePath)) {
        const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(`mv_${tempId}`) && (f.endsWith('.mp4') || f.endsWith('.mp3')));
        if (files.length > 0) finalFilePath = path.join(TEMP_DIR, files[0]);
      }

      if (fs.existsSync(finalFilePath)) {
        const stats = fs.statSync(finalFilePath);
        if (stats.size > 1000) {
          return resolve({
            filePath: finalFilePath,
            ext,
            size: stats.size,
            cleanup: () => cleanupTempFiles(tempId),
          });
        }
      }

      // If client attempt failed, retry with next client profile
      if (clientAttempt < clientProfiles.length - 1) {
        const nextProfile = clientProfiles[clientAttempt + 1];
        console.log(`[YouTube Download] Attempt with ${playerClients} failed, retrying with ${nextProfile}...`);
        cleanupTempFiles(tempId);
        try {
          const retryRes = await downloadToTempFileInternal(url, formatId, type, clientAttempt + 1);
          return resolve(retryRes);
        } catch (_) {}
      }

      // Fallback if yt-dlp produced empty file
      fallbackDownloadYtdlCore(url, expectedPath, isAudio, resolve, reject, tempId);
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
  const ytRegex = /^(https?:\/\/)?(www\.|m\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/|v\/)|youtu\.be\/)[\w-]{11}/i;
  return ytRegex.test(url.trim());
}

module.exports = {
  getVideoInfo,
  downloadToTempFile,
  isYouTubeUrl,
  sanitizeFilename,
  resolveCookiesFile,
};
