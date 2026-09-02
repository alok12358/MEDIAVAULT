const { spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');

const isWindows = process.platform === 'win32';
const BIN_DIR    = path.join(__dirname, '..', 'bin');
const YTDLP_BIN  = isWindows 
  ? path.join(BIN_DIR, 'yt-dlp.exe') 
  : (fs.existsSync(path.join(BIN_DIR, 'yt-dlp')) ? path.join(BIN_DIR, 'yt-dlp') : 'yt-dlp');
const FFMPEG_BIN = isWindows 
  ? path.join(BIN_DIR, 'ffmpeg.exe') 
  : (fs.existsSync(path.join(BIN_DIR, 'ffmpeg')) ? path.join(BIN_DIR, 'ffmpeg') : 'ffmpeg');
const TEMP_DIR   = path.join(__dirname, '..', 'temp_downloads');
const COOKIES_FILE = path.join(BIN_DIR, 'youtube_cookies.txt');

// Ensure temp_downloads directory exists
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

console.log(`[YouTube Service] OS: ${process.platform}, yt-dlp binary: ${YTDLP_BIN}, ffmpeg: ${FFMPEG_BIN}`);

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

const { isSafeUrl } = require('../utils/security');

/**
 * Fetches video metadata and available qualities from YouTube
 */
async function getVideoInfo(url) {
  if (!isSafeUrl(url)) {
    return { success: false, error: 'Invalid or restricted URL format' };
  }

  return new Promise((resolve) => {
    const args = [
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      '--ffmpeg-location', BIN_DIR,
      // Cookies give access to DASH formats (1080p/720p); without them YouTube only serves 360p
      ...(fs.existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : []),
      // tv_embedded gives all DASH formats (1080p,720p,...) without bot-check
      '--extractor-args', 'youtube:player_client=tv_embedded',
      '--extractor-retries', '5',
      '--',
      url,
    ];

    const proc = spawn(YTDLP_BIN, args);
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
        resolve({ success: false, error: 'Video info fetch timed out. Please try again.' });
      }
    }, 60000);

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !stdout.trim()) {
        console.error('[YouTube] yt-dlp error:', stderr);
        return resolve({
          success: false,
          error: stderr.includes('Private video')
            ? 'This video is private.'
            : stderr.includes('Video unavailable')
            ? 'This video is unavailable.'
            : 'Could not fetch video info. Please check the URL.',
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

        resolve(result);
      } catch (err) {
        console.error('[YouTube] JSON parse error:', err.message);
        resolve({ success: false, error: 'Failed to parse video details.' });
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      resolve({ success: false, error: `Failed to launch downloader engine: ${err.message}` });
    });
  });
}

function formatDuration(secs) {
  if (!secs) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}:${(m % 60).toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function extractQualities(formats) {
  const seen = new Set();
  const qualities = [];

  // DASH video-only formats (separate video stream, merged with audio by ffmpeg)
  const dashVideoFormats = formats
    .filter(f => f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none') && f.height)
    .sort((a, b) => (b.height || 0) - (a.height || 0));

  // Progressive formats (video+audio combined)
  const progressiveFormats = formats
    .filter(f => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && f.height)
    .sort((a, b) => (b.height || 0) - (a.height || 0));

  const allVideoFormats = [...dashVideoFormats, ...progressiveFormats]
    .sort((a, b) => (b.height || 0) - (a.height || 0));

  const standardHeights = [2160, 1440, 1080, 720, 480, 360, 240, 144];

  for (const targetH of standardHeights) {
    const matching = allVideoFormats.filter(f => f.height && Math.abs(f.height - targetH) <= 30);
    const label = `${targetH}p`;
    if (seen.has(label)) continue;

    if (matching.length > 0) {
      seen.add(label);
      // Prefer DASH video-only (higher quality) + bestaudio
      const dashMatch = dashVideoFormats.find(f => f.height && Math.abs(f.height - targetH) <= 30);
      const progressive = progressiveFormats.find(f => f.height && Math.abs(f.height - targetH) <= 30);
      const best = dashMatch || progressive;

      // If DASH video-only, merge with bestaudio via ffmpeg
      const formatId = dashMatch
        ? `${best.format_id}+bestaudio`
        : progressive
        ? `${best.format_id}`
        : `bestvideo[height<=${targetH}]+bestaudio/best[height<=${targetH}]/best`;

      const sizeBytes = best.filesize || best.filesize_approx;
      qualities.push({
        formatId,
        label,
        quality: targetH >= 1080 ? `${label} HD` : label,
        container: 'mp4',
        type: 'video',
        size: formatBytes(sizeBytes),
        ext: 'mp4',
      });
    }
    // Only show real formats — no fake quality options
    if (qualities.length >= 8) break;
  }

  // Audio MP3 option
  const bestAudio = formats
    .filter(f => f.vcodec === 'none' && f.acodec !== 'none')
    .sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];

  qualities.push({
    formatId:  'mp3_best',
    label:     'Audio Only',
    quality:   bestAudio ? `${Math.round(bestAudio.abr || 128)}kbps MP3` : '320kbps MP3',
    container: 'mp3',
    type:      'audio',
    size:      bestAudio?.filesize ? formatBytes(bestAudio.filesize) : null,
    ext:       'mp3',
  });

  return qualities.slice(0, 10);
}

/**
 * Downloads a video or extracts genuine MP3 audio to a temporary file
 * @param {string} url - YouTube URL
 * @param {string} formatId - format selector or 'mp3_best'
 * @param {string} type - 'video' | 'audio'
 * @returns {Promise<{ filePath: string, ext: string, size: number, cleanup: Function }>}
 */
function downloadToTempFile(url, formatId = null, type = 'video') {
  return new Promise((resolve, reject) => {
    const isAudio = type === 'audio' || formatId === 'mp3_best';
    const ext = isAudio ? 'mp3' : 'mp4';
    const tempId = crypto.randomBytes(8).toString('hex');
    const tempTemplate = path.join(TEMP_DIR, `mv_${tempId}.%(ext)s`);
    const expectedPath = path.join(TEMP_DIR, `mv_${tempId}.${ext}`);

    // Build format selector
    let formatSelector;
    if (isAudio) {
      formatSelector = null; // handled via -x flag below
    } else if (formatId && formatId !== 'mp3_best') {
      // formatId may be like "270+bestaudio" (DASH) or plain format id
      // Add fallback chain so if specific format not available, use height-based selector
      const heightMatch = formatId.match(/height[<=>]+(\d+)/);
      const targetH = heightMatch ? heightMatch[1] : null;
      if (targetH) {
        formatSelector = `${formatId}/bestvideo[height<=${targetH}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${targetH}]+bestaudio/best[height<=${targetH}]`;
      } else {
        formatSelector = `${formatId}/bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best`;
      }
    } else {
      formatSelector = 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best';
    }

    let args = [
      '--ffmpeg-location', BIN_DIR,
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--no-part',
      '--windows-filenames',
      ...(fs.existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : []),
      // tv_embedded gives all DASH formats (1080p,720p,...) without bot-check
      '--extractor-args', 'youtube:player_client=tv_embedded',
      '--extractor-retries', '5',
      '-o', tempTemplate,
    ];

    if (isAudio) {
      args.push(
        '-x',
        '--audio-format', 'mp3',
        '--audio-quality', '0'
      );
    } else {
      args.push('-f', formatSelector, '--merge-output-format', 'mp4');
    }

    args.push('--', url);

    console.log(`[YouTube] Starting ${isAudio ? 'MP3 Audio' : 'MP4 Video'} download: ${url} -> ${expectedPath}`);

    const proc = spawn(YTDLP_BIN, args);
    let stderr = '';

    proc.stderr.on('data', d => { stderr += d.toString(); });

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
        cleanupTempFiles(tempId);
        reject(new Error('Download operation timed out after 3 minutes'));
      }
    }, 180000);

    proc.on('close', (code) => {
      clearTimeout(timeout);
      
      // Look for the output file
      let finalFilePath = expectedPath;
      if (!fs.existsSync(finalFilePath)) {
        const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(`mv_${tempId}`) && (f.endsWith('.mp4') || f.endsWith('.mp3')));
        if (files.length > 0) {
          finalFilePath = path.join(TEMP_DIR, files[0]);
        }
      }

      // Check if output file exists and has valid size
      if (fs.existsSync(finalFilePath)) {
        try {
          const stats = fs.statSync(finalFilePath);
          if (stats.size > 100000) {
            console.log(`[YouTube] Download complete & ready: ${finalFilePath} (${(stats.size / 1024 / 1024).toFixed(1)} MB)`);
            return resolve({
              filePath: finalFilePath,
              ext,
              size: stats.size,
              cleanup: () => cleanupTempFiles(tempId),
            });
          }
        } catch (_) {}
      }

      // If we reach here, it actually failed
      cleanupTempFiles(tempId);
      reject(new Error(stderr.slice(0, 300) || `yt-dlp exited with code ${code}`));
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      cleanupTempFiles(tempId);
      reject(err);
    });
  });
}

function isYouTubeUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.includes('youtube.com') ||
      parsed.hostname.includes('youtu.be') ||
      parsed.hostname.includes('youtube-nocookie.com')
    );
  } catch {
    return false;
  }
}

module.exports = {
  getVideoInfo,
  downloadToTempFile,
  sanitizeFilename,
  isYouTubeUrl,
};
