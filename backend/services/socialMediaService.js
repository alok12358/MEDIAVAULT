const { spawn } = require('child_process');
const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');
const { isSafeUrl, sanitizeFilename } = require('../utils/security');

const isWindows = process.platform === 'win32';
const BIN_DIR    = path.join(__dirname, '..', 'bin');
const YTDLP_BIN  = isWindows 
  ? path.join(BIN_DIR, 'yt-dlp.exe') 
  : (fs.existsSync(path.join(BIN_DIR, 'yt-dlp')) ? path.join(BIN_DIR, 'yt-dlp') : 'yt-dlp');
const FFMPEG_BIN = isWindows 
  ? path.join(BIN_DIR, 'ffmpeg.exe') 
  : (fs.existsSync(path.join(BIN_DIR, 'ffmpeg')) ? path.join(BIN_DIR, 'ffmpeg') : 'ffmpeg');
const TEMP_DIR   = path.join(__dirname, '..', 'temp_downloads');

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

/**
 * Fetch metadata for any social video (TikTok, Twitter/X, Pinterest, etc.)
 */
async function getSocialVideoInfo(url) {
  if (!isSafeUrl(url)) {
    return { success: false, error: 'Invalid or restricted media URL' };
  }

  return new Promise((resolve) => {
    const args = [
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      '--ffmpeg-location', BIN_DIR,
      '--socket-timeout', '20',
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
        resolve({ success: false, error: 'Request timed out. Please verify the URL and try again.' });
      }
    }, 45000);

    proc.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !stdout.trim()) {
        console.error('[Social Media] yt-dlp error:', stderr);
        return resolve({
          success: false,
          error: stderr.includes('Private') ? 'This content is private.' : 'Could not fetch media. Please verify the link is public.'
        });
      }

      try {
        const raw = JSON.parse(stdout.trim().split('\n')[0]);
        
        // Find best video stream URL
        let bestVideoUrl = raw.url || null;
        if (!bestVideoUrl && Array.isArray(raw.formats)) {
          const videoFormats = raw.formats.filter(f => f.vcodec !== 'none' && f.url);
          if (videoFormats.length > 0) {
            videoFormats.sort((a, b) => (b.height || 0) - (a.height || 0));
            bestVideoUrl = videoFormats[0].url;
          }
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

        // Add default full quality option if empty
        if (qualities.length === 0) {
          qualities.push({
            formatId: 'best',
            quality: 'HD Video (No Watermark)',
            ext: 'mp4',
            url: bestVideoUrl || url,
            hasAudio: true
          });
        }

        resolve({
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
        resolve({ success: false, error: 'Failed to process media information.' });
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

  const tempId = crypto.randomBytes(8).toString('hex');
  const isAudio = type === 'audio';
  const outExtension = isAudio ? 'mp3' : 'mp4';
  const outputTemplate = path.join(TEMP_DIR, `mv_${tempId}.%(ext)s`);
  const finalFilePath = path.join(TEMP_DIR, `mv_${tempId}.${outExtension}`);

  const args = [
    '--no-playlist',
    '--no-warnings',
    '--ffmpeg-location', BIN_DIR,
    '-o', outputTemplate,
  ];

  if (isAudio) {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    args.push('-f', formatId && formatId !== 'best' ? `${formatId}+bestaudio/best` : 'bestvideo+bestaudio/best');
    args.push('--merge-output-format', 'mp4');
  }

  args.push('--', url);

  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP_BIN, args);

    const timeout = setTimeout(() => {
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
        reject(new Error('Media download timed out.'));
      }
    }, 90000);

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

      // Check for any file starting with tempId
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
