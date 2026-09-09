const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { getYtDlpPathSync, getFfmpegPath, ensureYtDlpReady } = require('../utils/binManager');
const { isSafeUrl } = require('../utils/security');

// ─── Facebook Video Service ───────────────────────────────────────────────────
// Uses yt-dlp extraction with clean fallback to scrape public Facebook videos & reels

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function getProxyArgs() {
  const proxy = process.env.HTTP_PROXY || process.env.HTTPS_PROXY || null;
  if (proxy) {
    return ['--proxy', proxy];
  }
  if (process.platform === 'linux') {
    return ['--proxy', 'http://127.0.0.1:8118'];
  }
  return [];
}

function isFBUrl(url) {
  if (!url || typeof url !== 'string') return false;
  let cleanUrl = url.trim();
  if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
    cleanUrl = 'https://' + cleanUrl;
  }
  try {
    const parsed = new URL(cleanUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      host.includes('facebook.com') ||
      host.includes('fb.com') ||
      host.includes('fb.watch') ||
      host.includes('fb.me')
    );
  } catch {
    return false;
  }
}

function isFBStoryUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /facebook\.com\/(?:stories\/|story\.php|share\/p\/|share\/r\/|share\/v\/)/i.test(url);
}

function buildMediaVaultFBFilename(title, quality, type) {
  const isAudio = type === 'audio';
  const isImage = type === 'image' || type === 'photo';
  const ext = isAudio ? 'mp3' : (isImage ? 'jpg' : 'mp4');

  let clean = (title || 'Facebook_Media')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_');

  clean = clean.replace(/^mediavault_+/i, '').replace(/^fb_+/i, '');
  if (!clean || clean === '_') clean = isAudio ? 'Audio' : (isImage ? 'Story_Photo' : 'Video');
  if (clean.length > 50) clean = clean.substring(0, 50).replace(/_+$/, '');

  let qTag = '';
  if (isAudio) {
    qTag = '320kbps';
  } else if (isImage) {
    qTag = 'HD_Photo';
  } else {
    const qStr = String(quality || '').toLowerCase();
    if (qStr.includes('1080')) qTag = '1080p_FullHD';
    else if (qStr.includes('720')) qTag = '720p_HD';
    else if (qStr.includes('360')) qTag = '360p_SD';
    else qTag = 'HD';
  }

  return `MediaVault_FB_${clean}_${qTag}.${ext}`;
}

function normalizeFBUrl(url) {
  try {
    let cleanUrl = (url || '').trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      cleanUrl = 'https://' + cleanUrl;
    }
    const u = new URL(cleanUrl);
    ['fbclid', 'ref', 'mibextid', 'rdid', 'idorvanity'].forEach(p => u.searchParams.delete(p));
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Extract video and story download links from a public Facebook URL
 * @param {string} url - Facebook video or story URL
 */
async function getFBVideoInfo(url) {
  const normalizedUrl = normalizeFBUrl(url);

  if (!isFBUrl(normalizedUrl) || !isSafeUrl(normalizedUrl)) {
    return { success: false, error: 'Please provide a valid public Facebook video or story URL', code: 400 };
  }

  // 1. PRIMARY ENGINE: Fast extraction via yt-dlp
  try {
    const ytdlpBin = await ensureYtDlpReady();
    const ffmpegBin = getFfmpegPath();
    const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;

    const proxyUrl = process.env.HTTP_PROXY || process.env.HTTPS_PROXY || null;
    const spawnEnv = {
      ...process.env,
      ...(proxyUrl ? { http_proxy: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl } : {}),
    };

    const args = [
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      ...getProxyArgs(),
      ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
      '--socket-timeout', '25',
      '--',
      normalizedUrl,
    ];

    const result = await new Promise((resolve) => {
      let resolved = false;
      const safeResolve = (d) => { if (!resolved) { resolved = true; resolve(d); } };

      let proc;
      try {
        proc = spawn(ytdlpBin, args, { env: spawnEnv });
      } catch (err) {
        return safeResolve({ success: false, error: err.message });
      }

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', d => { stdout += d.toString(); });
      proc.stderr.on('data', d => { stderr += d.toString(); });

    const isStory = isFBStoryUrl(normalizedUrl);
    const timeoutMs = isStory ? 8000 : 25000;

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        safeResolve({ success: false, error: 'Request timed out' });
      }
    }, timeoutMs);

      proc.on('error', err => {
        clearTimeout(timeout);
        safeResolve({ success: false, error: err.message });
      });

      proc.on('close', code => {
        clearTimeout(timeout);
        if (code !== 0 || !stdout.trim()) {
          return safeResolve({ success: false, error: stderr.trim() });
        }

        try {
          const raw = JSON.parse(stdout.trim().split('\n')[0]);
          safeResolve({ success: true, raw });
        } catch (e) {
          safeResolve({ success: false, error: 'JSON parse failure' });
        }
      });
    });

    if (result.success && result.raw) {
      const raw = result.raw;
      const formats = Array.isArray(raw.formats) ? raw.formats : [];

      // Progressive formats with both audio and video
      const progressive = formats.filter(f => f && f.url && f.vcodec !== 'none' && f.acodec !== 'none');
      progressive.sort((a, b) => ((b.width || 0) * (b.height || 0) || (b.tbr || 0)) - ((a.width || 0) * (a.height || 0) || (a.tbr || 0)));

      const hdFormat = progressive.find(f => f.format_id === 'hd' || (f.height && f.height >= 720)) || progressive[0];
      const sdFormat = progressive.find(f => f.format_id === 'sd' || (f.height && f.height < 720)) || progressive[progressive.length - 1];

      const has1080p = formats.some(f => (f.height && f.height >= 1080) || (f.width && f.width >= 1080) || (f.format_note && f.format_note.includes('1080')));

      const links = [];

      // 1. 1080p Full HD Video Option
      if (has1080p || formats.length > 5) {
        links.push({
          label: '1080p Full HD',
          url: `/api/facebook/download?url=${encodeURIComponent(normalizedUrl)}&formatId=1080p&type=video`,
          quality: '1080p',
          resolution: '1080p',
          type: 'video',
          isDirect: false,
          note: 'Best quality with audio (Full HD)',
        });
      }

      // 2. 720p HD Video Option
      if (hdFormat && hdFormat.url) {
        links.push({
          label: '720p HD Video',
          url: hdFormat.url,
          quality: '720p',
          resolution: '720p',
          type: 'video',
          isDirect: true,
          note: 'Fast direct download (HD)',
        });
      } else {
        links.push({
          label: '720p HD Video',
          url: `/api/facebook/download?url=${encodeURIComponent(normalizedUrl)}&formatId=720p&type=video`,
          quality: '720p',
          resolution: '720p',
          type: 'video',
          isDirect: false,
          note: 'High quality with audio',
        });
      }

      // 3. 360p / SD Video Option
      if (sdFormat && sdFormat.url && sdFormat.url !== hdFormat?.url) {
        links.push({
          label: '360p / SD Video',
          url: sdFormat.url,
          quality: '360p',
          resolution: '360p',
          type: 'video',
          isDirect: true,
          note: 'Standard quality',
        });
      } else {
        links.push({
          label: '360p / SD Video',
          url: `/api/facebook/download?url=${encodeURIComponent(normalizedUrl)}&formatId=360p&type=video`,
          quality: '360p',
          resolution: '360p',
          type: 'video',
          isDirect: false,
          note: 'Standard quality',
        });
      }

      // 4. MP3 Audio Option (Studio Quality)
      links.push({
        label: 'MP3 Audio (Studio Quality)',
        url: `/api/facebook/download?url=${encodeURIComponent(normalizedUrl)}&type=audio`,
        quality: 'MP3',
        resolution: 'Audio (MP3)',
        type: 'audio',
        isDirect: false,
        note: 'High-bitrate MP3 sound',
      });

      if (links.length > 0) {
        return {
          success: true,
          video: {
            title: raw.title || raw.description || 'Facebook Video',
            thumbnail: raw.thumbnail || (raw.thumbnails && raw.thumbnails.length > 0 ? raw.thumbnails[raw.thumbnails.length - 1].url : null),
            duration: raw.duration || 0,
            url: normalizedUrl,
            links,
          }
        };
      }
    } else if (result.error && (result.error.includes('Private') || result.error.includes('login'))) {
      return { success: false, error: 'This Facebook video is private. Only public videos can be downloaded.', code: 403 };
    }
  } catch (err) {
    console.warn('[Facebook Service] yt-dlp extraction failed, trying web scraper fallback:', err.message);
  }

  // 2. FALLBACK: Scrape public page HTML
  return await getFBVideoInfoHtmlFallback(normalizedUrl);
}

/**
 * Fallback HTML Scraper (Enhanced for Videos, Reels & Stories)
 */
async function getFBVideoInfoHtmlFallback(url) {
  try {
    const isStory = isFBStoryUrl(url);
    const mobileUrl = url.replace('www.facebook.com', 'm.facebook.com');
    const response = await axios.get(mobileUrl, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/xhtml+xml',
        'Cache-Control': 'no-cache',
      },
      timeout: 15000,
      maxRedirects: 5,
    });

    const html = response.data;
    const hdUrl = extractVideoUrl(html, 'hd');
    const sdUrl = extractVideoUrl(html, 'sd');
    const photoUrl = extractPhotoUrl(html);
    const title = extractTitle(html);
    const thumb = extractThumbnail(html) || photoUrl;

    if (!hdUrl && !sdUrl && !photoUrl) {
      return {
        success: false,
        error: isStory
          ? 'Could not extract Facebook Story. The story may be expired, private, or restricted to friends.'
          : 'Could not extract video. Make sure the video or story is public and accessible.',
        code: 404,
      };
    }

    const links = [];
    if (hdUrl) {
      links.push({
        label: isStory ? '1080p / HD Video Story' : 'HD Video',
        url: hdUrl,
        quality: 'HD',
        type: 'video',
        isDirect: true,
        note: isStory ? 'High-definition story video' : 'Fast direct download (HD)'
      });
    }
    if (sdUrl && sdUrl !== hdUrl) {
      links.push({
        label: isStory ? 'SD Video Story' : 'SD Video',
        url: sdUrl,
        quality: 'SD',
        type: 'video',
        isDirect: true,
        note: isStory ? 'Standard quality story video' : 'Standard quality'
      });
    }
    if (photoUrl && (!hdUrl && !sdUrl || isStory)) {
      links.push({
        label: 'Story Photo (High Resolution HD)',
        url: photoUrl,
        quality: 'Photo HD',
        type: 'image',
        isDirect: true,
        note: 'Original high-res Facebook Story picture'
      });
    }
    if (hdUrl || sdUrl) {
      links.push({
        label: 'MP3 Audio (Studio Quality)',
        url: `/api/facebook/download?url=${encodeURIComponent(url)}&type=audio`,
        quality: 'MP3',
        type: 'audio',
        isDirect: false,
        note: 'High-bitrate MP3 sound track'
      });
    }

    return {
      success: true,
      video: {
        title: title || (isStory ? 'Facebook Story' : 'Facebook Video'),
        thumbnail: thumb || null,
        url,
        isStory,
        links,
      },
    };
  } catch (err) {
    console.error('[Facebook Fallback] error:', err.message);
    return { success: false, error: 'Failed to fetch Facebook media. Please check the URL and try again.', code: 500 };
  }
}

function extractVideoUrl(html, quality = 'hd') {
  const patterns = quality === 'hd' ? [
    /"hd_src":"([^"]+)"/,
    /"hd_src_no_ratelimit":"([^"]+)"/,
    /hd_src\\u003A\\u0022([^\\]+)\\u0022/,
    /"playable_url_quality_hd":"([^"]+)"/,
    /"browser_native_hd_url":"([^"]+)"/,
    /browser_native_hd_url\\u003A\\u0022([^\\]+)\\u0022/,
    /"hd_url":"([^"]+)"/,
  ] : [
    /"sd_src":"([^"]+)"/,
    /"sd_src_no_ratelimit":"([^"]+)"/,
    /"playable_url":"([^"]+)"/,
    /sd_src\\u003A\\u0022([^\\]+)\\u0022/,
    /"browser_native_sd_url":"([^"]+)"/,
    /browser_native_sd_url\\u003A\\u0022([^\\]+)\\u0022/,
    /"sd_url":"([^"]+)"/,
    /property="og:video" content="([^"]+)"/,
    /content="([^"]+)" property="og:video"/,
    /property="og:video:url" content="([^"]+)"/,
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match && match[1]) {
      try {
        let clean = match[1]
          .replace(/\\/g, '')
          .replace(/\\u0026/g, '&')
          .replace(/&amp;/g, '&')
          .replace(/\\u003D/g, '=');
        if (clean.startsWith('http://') || clean.startsWith('https://')) {
          return clean;
        }
      } catch (_) {}
    }
  }
  return null;
}

function extractPhotoUrl(html) {
  const patterns = [
    /"story_image":\{"uri":"([^"]+)"/,
    /"full_res_image":\{"uri":"([^"]+)"/,
    /"image":\{"uri":"([^"]+)"/,
    /property="og:image" content="([^"]+)"/,
    /content="([^"]+)" property="og:image"/,
    /property="og:image:secure_url" content="([^"]+)"/,
    /"preferred_thumbnail":\{"uri":"([^"]+)"/,
  ];
  for (const p of patterns) {
    const match = html.match(p);
    if (match && match[1]) {
      try {
        let clean = match[1].replace(/\\/g, '').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');
        if (clean.includes('fbcdn.net') && !clean.includes('rsrc.php')) {
          return clean;
        }
      } catch (_) {}
    }
  }
  return null;
}

function extractTitle(html) {
  const patterns = [
    /<title>([^<]+)<\/title>/,
    /"og:title" content="([^"]+)"/,
    /property="og:title" content="([^"]+)"/,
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
    /property="og:image" content="([^"]+)"/,
    /"thumbnailUrl":"([^"]+)"/,
    /"preferred_thumbnail":\{"uri":"([^"]+)"/,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) return m[1].replace(/\\/g, '').replace(/&amp;/g, '&');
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

module.exports = {
  getFBVideoInfo,
  isFBUrl,
  isFBStoryUrl,
  normalizeFBUrl,
  buildMediaVaultFBFilename,
};
