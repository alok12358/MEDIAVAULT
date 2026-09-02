/**
 * ═══════════════════════════════════════════════════════════════
 * MediaVault Binary Manager (yt-dlp & ffmpeg)
 * Auto-resolves binaries on Windows, Linux (Azure App Service), & Mac
 * Auto-downloads Linux yt-dlp binary if missing on cloud servers
 * ═══════════════════════════════════════════════════════════════
 */

const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawnSync } = require('child_process');

const isWindows = process.platform === 'win32';
const BIN_DIR = path.join(__dirname, '..', 'bin');

if (!fs.existsSync(BIN_DIR)) {
  fs.mkdirSync(BIN_DIR, { recursive: true });
}

// ─── 1. Resolve FFmpeg Binary ─────────────────────────────────
function getFfmpegPath() {
  // Option A: Windows local binary
  if (isWindows && fs.existsSync(path.join(BIN_DIR, 'ffmpeg.exe'))) {
    return path.join(BIN_DIR, 'ffmpeg.exe');
  }

  // Option B: ffmpeg-static npm package (precompiled for Linux & Windows)
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath && fs.existsSync(staticPath)) {
      return staticPath;
    }
  } catch (_) {}

  // Option C: Local linux binary in bin folder
  if (fs.existsSync(path.join(BIN_DIR, 'ffmpeg'))) {
    return path.join(BIN_DIR, 'ffmpeg');
  }

  // Option D: System PATH
  return 'ffmpeg';
}

// ─── 2. Resolve yt-dlp Binary ──────────────────────────────────
let _downloadingYtDlpPromise = null;

function downloadLinuxYtDlp() {
  if (_downloadingYtDlpPromise) return _downloadingYtDlpPromise;

  _downloadingYtDlpPromise = new Promise((resolve) => {
    const targetPath = path.join(BIN_DIR, 'yt-dlp');
    console.log('[BinManager] Downloading Linux standalone yt-dlp binary to:', targetPath);

    const file = fs.createWriteStream(targetPath);
    const downloadUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

    function fetchWithRedirect(url, redirectCount = 0) {
      if (redirectCount > 5) {
        console.error('[BinManager] Too many redirects downloading yt-dlp');
        return resolve(null);
      }

      https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return fetchWithRedirect(res.headers.location, redirectCount + 1);
        }

        if (res.statusCode !== 200) {
          console.error(`[BinManager] Download failed with status: ${res.statusCode}`);
          return resolve(null);
        }

        res.pipe(file);
        file.on('finish', () => {
          file.close(() => {
            try {
              fs.chmodSync(targetPath, 0o755);
              console.log('[BinManager] ✅ Successfully installed yt-dlp binary with execute permissions');
              resolve(targetPath);
            } catch (err) {
              console.error('[BinManager] chmod failed:', err.message);
              resolve(targetPath);
            }
          });
        });
      }).on('error', (err) => {
        console.error('[BinManager] Error downloading yt-dlp:', err.message);
        fs.unlink(targetPath, () => {});
        resolve(null);
      });
    }

    fetchWithRedirect(downloadUrl);
  });

  return _downloadingYtDlpPromise;
}

function getYtDlpPathSync() {
  // Windows
  if (isWindows) {
    const winBin = path.join(BIN_DIR, 'yt-dlp.exe');
    if (fs.existsSync(winBin)) return winBin;
    return 'yt-dlp.exe';
  }

  // Linux / Azure App Service
  const linuxBin = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(linuxBin)) {
    try { fs.chmodSync(linuxBin, 0o755); } catch (_) {}
    return linuxBin;
  }

  // Check system PATH
  try {
    const test = spawnSync('which', ['yt-dlp']);
    if (test.status === 0 && test.stdout.toString().trim()) {
      return test.stdout.toString().trim();
    }
  } catch (_) {}

  // Trigger background auto-download for subsequent requests
  downloadLinuxYtDlp();

  return linuxBin;
}

async function ensureYtDlpReady() {
  if (isWindows) return getYtDlpPathSync();

  const linuxBin = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(linuxBin)) {
    try { fs.chmodSync(linuxBin, 0o755); } catch (_) {}
    return linuxBin;
  }

  const downloaded = await downloadLinuxYtDlp();
  return downloaded || linuxBin;
}

// Pre-warm on startup
if (!isWindows && !fs.existsSync(path.join(BIN_DIR, 'yt-dlp'))) {
  ensureYtDlpReady().catch(() => {});
}

module.exports = {
  getFfmpegPath,
  getYtDlpPathSync,
  ensureYtDlpReady,
  BIN_DIR,
};
