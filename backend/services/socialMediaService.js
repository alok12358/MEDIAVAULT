const { spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');
const { getYtDlpPathSync, getFfmpegPath, ensureYtDlpReady, BIN_DIR } = require('../utils/binManager');
const { isSafeUrl, sanitizeFilename } = require('../utils/security');

const TEMP_DIR = path.join(__dirname, '..', 'temp_downloads');
const COOKIES_FILE = path.join(__dirname, '..', 'cookies.txt');

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

function getProxyArgs() {
  if (process.env.HTTP_PROXY || process.env.HTTPS_PROXY) {
    return ['--proxy', process.env.HTTP_PROXY || process.env.HTTPS_PROXY];
  }
  if (process.platform === 'linux') {
    return ['--proxy', 'http://127.0.0.1:8118'];
  }
  return [];
}


/**
 * Fetch metadata for any social video (TikTok, Twitter/X, Pinterest, etc.)
 */
async function getSocialVideoInfo(url) {
  if (!isSafeUrl(url)) {
    return { success: false, error: 'Invalid or restricted media URL' };
  }

  const ytdlpBin = await ensureYtDlpReady();
  const ffmpegBin = getFfmpegPath();
  const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;

  return new Promise((resolve) => {
    let resolved = false;
    function safeResolve(d) {
      if (resolved) return;
      resolved = true;
      resolve(d);
    }

    const args = [
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      ...getProxyArgs(),
      ...(fs.existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : []),
      ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
      '--socket-timeout', '25',
      '--',
      url,
    ];

    let proc;
    try {
      proc = spawn(ytdlpBin, args);
    } catch (err) {
      console.warn('[Social Media] Spawn failed:', err.message);
      return safeResolve({ success: false, error: 'Downloader engine is initializing. Please retry in a few seconds.' });
    }

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('error', (err) => {
      console.warn('[Social Media] yt-dlp error:', err.message);
      safeResolve({ success: false, error: 'Failed to access downloader binary.' });
    });

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        safeResolve({ success: false, error: 'Request timed out. Please verify the URL and try again.' });
      }
    }, 45000);

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !stdout.trim()) {
        console.error('[Social Media] yt-dlp error output:', stderr);
        return safeResolve({
          success: false,
          error: stderr.includes('Private') ? 'This content is private.' : 'Could not fetch media. Please verify the link is public.'
        });
      }

      try {
        const raw = JSON.parse(stdout.trim().split('\n')[0]);
        
        // Find best video stream URL that has embedded audio
        let bestVideoUrl = null;

        if (Array.isArray(raw.formats)) {
          const progressiveFormats = raw.formats.filter(f => {
            if (!f || !f.url) return false;
            if (f.vcodec === 'none') return false; // audio-only
            if (f.acodec === 'none') return false; // video-only DASH
            if (f.format_id && f.format_id.startsWith('dash-') && f.format_id.endsWith('v')) return false;

            // Check Instagram efg parameter
            try {
              const u = new URL(f.url);
              const efg = u.searchParams.get('efg');
              if (efg) {
                const decoded = Buffer.from(efg, 'base64').toString();
                if (decoded.includes('progressive')) return true;
                if (decoded.includes('dash_r2') || decoded.includes('ig-xpvds')) return false;
              }
            } catch (_) {}

            return !f.format_id.startsWith('dash-') && (f.ext === 'mp4' || f.acodec !== 'none');
          });

          if (progressiveFormats.length > 0) {
            progressiveFormats.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
            bestVideoUrl = progressiveFormats[0].url;
          }
        }

        // Fallback: if raw.url is not a DASH video-only stream
        if (!bestVideoUrl && raw.url && !raw.url.includes('dash_r2') && raw.acodec !== 'none') {
          bestVideoUrl = raw.url;
        }

        // Final fallback
        if (!bestVideoUrl) {
          bestVideoUrl = raw.url || (raw.formats && raw.formats.find(f => f.url)?.url) || null;
        }

        const qualities = [];
        if (Array.isArray(raw.formats)) {
          const seen = new Set();
          raw.formats
            .filter(f => f.vcodec !== 'none' && f.url)
            .sort((a, b) => (b.height || 0) - (a.height || 0))
            .forEach(f => {
              const label = f.height ? `${f.height}p` : (f.format_note || 'HD MP4');
              if (!seen.has(label)) {
                seen.add(label);
                qualities.push({
                  formatId: f.format_id,
                  quality: label,
                  ext: f.ext || 'mp4',
                  url: f.url,
                  filesize: f.filesize || f.filesize_approx || null,
                  hasAudio: f.acodec !== 'none'
                });
              }
            });
        }

        if (qualities.length === 0) {
          qualities.push({
            formatId: 'best',
            quality: 'HD Video (No Watermark)',
            ext: 'mp4',
            url: bestVideoUrl || url,
            hasAudio: true
          });
        }

        safeResolve({
          success: true,
          video: {
            id: raw.id,
            title: raw.title || raw.description || 'Social Media Video',
            description: raw.description || '',
            thumbnail: raw.thumbnail || (raw.thumbnails && raw.thumbnails.length > 0 ? raw.thumbnails[raw.thumbnails.length - 1].url : null),
            duration: raw.duration || 0,
            uploader: raw.uploader || raw.uploader_id || raw.channel || 'User',
            uploaderHandle: raw.uploader_id ? `@${raw.uploader_id}` : '',
            uploaderAvatar: raw.channel_url || null,
            likeCount: raw.like_count || 0,
            commentCount: raw.comment_count || 0,
            shareCount: raw.repost_count || raw.share_count || 0,
            videoUrl: bestVideoUrl,
            qualities: qualities.slice(0, 5),
            webpageUrl: raw.webpage_url || url,
          }
        });
      } catch (err) {
        console.error('[Social Media] JSON parse error:', err);
        safeResolve({ success: false, error: 'Failed to process media information.' });
      }
    });
  });
}

/**
 * Download social video to a temporary file using yt-dlp & ffmpeg
 */
async function downloadSocialMedia(url, formatId = null, type = 'video') {
  if (!isSafeUrl(url)) {
    throw new Error('Invalid or restricted media URL');
  }

  const ytdlpBin = await ensureYtDlpReady();
  const ffmpegBin = getFfmpegPath();
  const ffmpegDir = (path.isAbsolute(ffmpegBin) && fs.existsSync(ffmpegBin)) ? path.dirname(ffmpegBin) : null;

  const tempId = crypto.randomBytes(8).toString('hex');
  const isAudio = type === 'audio';
  const outExtension = isAudio ? 'mp3' : 'mp4';
  const outputTemplate = path.join(TEMP_DIR, `mv_${tempId}.%(ext)s`);
  const finalFilePath = path.join(TEMP_DIR, `mv_${tempId}.${outExtension}`);

  const args = [
    '--no-playlist',
    '--no-warnings',
    ...getProxyArgs(),
    ...(fs.existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : []),
    ...(ffmpegDir ? ['--ffmpeg-location', ffmpegDir] : []),
    '-o', outputTemplate,
  ];

  if (isAudio) {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    let fmt = 'bestvideo+bestaudio/best';
    if (formatId === '1080p') {
      fmt = 'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best';
    } else if (formatId === '720p') {
      fmt = 'bestvideo[height<=720]+bestaudio/best[height<=720]/best';
    } else if (formatId === '480p') {
      fmt = 'bestvideo[height<=480]+bestaudio/best[height<=480]/best';
    } else if (formatId === '360p') {
      fmt = 'bestvideo[height<=360]+bestaudio/best[height<=360]/best';
    } else if (formatId && formatId !== 'best') {
      fmt = `${formatId}+bestaudio/best`;
    }
    args.push('-f', fmt);
    args.push('--merge-output-format', 'mp4');
  }

  args.push('--', url);

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(ytdlpBin, args);
    } catch (err) {
      return reject(new Error('Downloader engine is initializing.'));
    }

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
        reject(new Error('Media download timed out.'));
      }
    }, 90000);

    proc.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        return reject(new Error('Failed to process download stream.'));
      }

      if (fs.existsSync(finalFilePath)) {
        return resolve({
          filePath: finalFilePath,
          cleanup: () => {
            try { if (fs.existsSync(finalFilePath)) fs.unlinkSync(finalFilePath); } catch (_) {}
          }
        });
      }

      const matches = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(`mv_${tempId}`));
      if (matches.length > 0) {
        const foundPath = path.join(TEMP_DIR, matches[0]);
        return resolve({
          filePath: foundPath,
          cleanup: () => {
            try { if (fs.existsSync(foundPath)) fs.unlinkSync(foundPath); } catch (_) {}
          }
        });
      }

      reject(new Error('Processed file not found on server.'));
    });
  });
}

module.exports = {
  getSocialVideoInfo,
  downloadSocialMedia,
  sanitizeFilename,
};
