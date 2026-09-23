/**
 * ═══════════════════════════════════════════════════════════════
 * MediaVault Binary Manager (yt-dlp & ffmpeg)
 * Auto-resolves binaries on Windows, Linux (Azure App Service), & Mac
 * Auto-downloads Linux standalone yt-dlp_linux binary if missing
 * Uses /tmp on Linux to guarantee execution permissions on Azure
 * ═══════════════════════════════════════════════════════════════
 */

const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawnSync } = require('child_process');

const isWindows = process.platform === 'win32';
const BIN_DIR = path.join(__dirname, '..', 'bin');
const TMP_BIN_DIR = isWindows ? BIN_DIR : '/tmp';
const TMP_YT_DLP = isWindows ? path.join(BIN_DIR, 'yt-dlp.exe') : '/tmp/yt-dlp';
const TMP_FFMPEG = isWindows ? path.join(BIN_DIR, 'ffmpeg.exe') : '/tmp/ffmpeg';

if (!fs.existsSync(BIN_DIR)) {
  try { fs.mkdirSync(BIN_DIR, { recursive: true }); } catch (_) {}
}

// ─── 1. Resolve FFmpeg Binary ─────────────────────────────────
function getFfmpegPath() {
  // Option A: Windows local binary
  if (isWindows && fs.existsSync(path.join(BIN_DIR, 'ffmpeg.exe'))) {
    return path.join(BIN_DIR, 'ffmpeg.exe');
  }

  // Option B: Linux / Azure App Service local /tmp copy (bypasses SMB/CIFS noexec)
  if (!isWindows && fs.existsSync(TMP_FFMPEG)) {
    try { fs.chmodSync(TMP_FFMPEG, 0o755); } catch (_) {}
    return TMP_FFMPEG;
  }

  // Option C: ffmpeg-static npm package (precompiled for Linux & Windows)
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath && fs.existsSync(staticPath)) {
      if (!isWindows) {
        // Copy to /tmp to guarantee execute permissions in Azure App Service
        try {
          if (!fs.existsSync(TMP_FFMPEG) || fs.statSync(TMP_FFMPEG).size !== fs.statSync(staticPath).size) {
            fs.copyFileSync(staticPath, TMP_FFMPEG);
            fs.chmodSync(TMP_FFMPEG, 0o755);
          }
          return TMP_FFMPEG;
        } catch (_) {
          return staticPath;
        }
      }
      return staticPath;
    }
  } catch (_) {}

  // Option D: Local linux binary in bin folder
  const localLinuxFfmpeg = path.join(BIN_DIR, 'ffmpeg');
  if (fs.existsSync(localLinuxFfmpeg)) {
    if (!isWindows) {
      try {
        fs.copyFileSync(localLinuxFfmpeg, TMP_FFMPEG);
        fs.chmodSync(TMP_FFMPEG, 0o755);
        return TMP_FFMPEG;
      } catch (_) {
        return localLinuxFfmpeg;
      }
    }
    return localLinuxFfmpeg;
  }

  // Option E: System PATH
  if (!isWindows) {
    if (fs.existsSync('/usr/bin/ffmpeg')) return '/usr/bin/ffmpeg';
    if (fs.existsSync('/usr/local/bin/ffmpeg')) return '/usr/local/bin/ffmpeg';
  }
  return 'ffmpeg';
}

// ─── 2. Resolve yt-dlp Binary ──────────────────────────────────
let _downloadingYtDlpPromise = null;

function downloadLinuxYtDlp() {
  if (_downloadingYtDlpPromise) return _downloadingYtDlpPromise;

  _downloadingYtDlpPromise = new Promise((resolve) => {
    // Download directly to /tmp/yt-dlp for guaranteed execution on Azure
    const targetPath = TMP_YT_DLP;
    console.log('[BinManager] Downloading Linux standalone yt-dlp_linux to:', targetPath);

    const downloadUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

    function fetchWithRedirect(url, redirectCount = 0) {
      if (redirectCount > 5) {
        console.error('[BinManager] Too many redirects downloading yt-dlp_linux');
        _downloadingYtDlpPromise = null;
        return resolve(null);
      }

      const file = fs.createWriteStream(targetPath);
      https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          file.close();
          try { fs.unlinkSync(targetPath); } catch (_) {}
          return fetchWithRedirect(res.headers.location, redirectCount + 1);
        }

        if (res.statusCode !== 200) {
          file.close();
          try { fs.unlinkSync(targetPath); } catch (_) {}
          console.error(`[BinManager] Download failed with status: ${res.statusCode}`);
          _downloadingYtDlpPromise = null;
          return resolve(null);
        }

        res.pipe(file);
        file.on('finish', () => {
          file.close(() => {
            try {
              fs.chmodSync(targetPath, 0o755);
              console.log('[BinManager] ✅ Successfully installed standalone yt-dlp_linux with execute permissions at:', targetPath);

              // Also try to mirror into BIN_DIR if writable
              try {
                fs.copyFileSync(targetPath, path.join(BIN_DIR, 'yt-dlp'));
              } catch (_) {}

              resolve(targetPath);
            } catch (err) {
              console.error('[BinManager] chmod failed:', err.message);
              resolve(targetPath);
            }
          });
        });
      }).on('error', (err) => {
        console.error('[BinManager] Error downloading yt-dlp_linux:', err.message);
        file.close();
        try { fs.unlinkSync(targetPath); } catch (_) {}
        _downloadingYtDlpPromise = null;
        resolve(null);
      });
    }

    fetchWithRedirect(downloadUrl);
  });

  return _downloadingYtDlpPromise;
}

let cachedResolvedYtDlp = null;

function getYtDlpPathSync() {
  if (cachedResolvedYtDlp && fs.existsSync(cachedResolvedYtDlp)) {
    return cachedResolvedYtDlp;
  }

  // Windows
  if (isWindows) {
    const winBin = path.join(BIN_DIR, 'yt-dlp.exe');
    if (fs.existsSync(winBin)) {
      cachedResolvedYtDlp = winBin;
      return winBin;
    }
    return 'yt-dlp.exe';
  }

  // Linux / Cloud / Lightsail
  // Step 0: Check standard system install paths
  if (fs.existsSync('/usr/local/bin/yt-dlp')) {
    cachedResolvedYtDlp = '/usr/local/bin/yt-dlp';
    return cachedResolvedYtDlp;
  }
  if (fs.existsSync('/usr/bin/yt-dlp')) {
    cachedResolvedYtDlp = '/usr/bin/yt-dlp';
    return cachedResolvedYtDlp;
  }

  // Step 1: If /tmp/yt-dlp exists and is valid (> 10MB standalone binary), use it
  if (fs.existsSync(TMP_YT_DLP)) {
    try {
      const stat = fs.statSync(TMP_YT_DLP);
      if (stat.size > 10000000) {
        try { fs.chmodSync(TMP_YT_DLP, 0o755); } catch (_) {}
        cachedResolvedYtDlp = TMP_YT_DLP;
        return TMP_YT_DLP;
      }
    } catch (_) {}
  }

  // Step 2: If repo has backend/bin/yt-dlp, copy to /tmp to avoid SMB/CIFS permission issues
  const repoBin = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(repoBin)) {
    try {
      const stat = fs.statSync(repoBin);
      if (stat.size > 10000000) {
        fs.copyFileSync(repoBin, TMP_YT_DLP);
        fs.chmodSync(TMP_YT_DLP, 0o755);
        cachedResolvedYtDlp = TMP_YT_DLP;
        return TMP_YT_DLP;
      }
    } catch (_) {}
  }

  // Step 3: Check system PATH
  try {
    const test = spawnSync('which', ['yt-dlp']);
    if (test.status === 0 && test.stdout.toString().trim()) {
      cachedResolvedYtDlp = test.stdout.toString().trim();
      return cachedResolvedYtDlp;
    }
  } catch (_) {}

  // Trigger background auto-download if not ready
  downloadLinuxYtDlp().catch(() => {});

  return TMP_YT_DLP;
}

async function ensureYtDlpReady() {
  if (isWindows) return getYtDlpPathSync();

  // 1. Check /tmp/yt-dlp
  if (fs.existsSync(TMP_YT_DLP)) {
    try {
      const stat = fs.statSync(TMP_YT_DLP);
      if (stat.size > 10000000) {
        try { fs.chmodSync(TMP_YT_DLP, 0o755); } catch (_) {}
        return TMP_YT_DLP;
      }
    } catch (_) {}
  }

  // 2. Copy from repo backend/bin/yt-dlp to /tmp/yt-dlp
  const repoBin = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(repoBin)) {
    try {
      const stat = fs.statSync(repoBin);
      if (stat.size > 10000000) {
        fs.copyFileSync(repoBin, TMP_YT_DLP);
        fs.chmodSync(TMP_YT_DLP, 0o755);
        return TMP_YT_DLP;
      }
    } catch (err) {
      console.warn('[BinManager] Failed to copy repo yt-dlp to /tmp:', err.message);
    }
  }

  // 3. Check system PATH
  try {
    const test = spawnSync('which', ['yt-dlp']);
    if (test.status === 0 && test.stdout.toString().trim()) {
      return test.stdout.toString().trim();
    }
  } catch (_) {}

  // 4. Download standalone linux executable
  const downloaded = await downloadLinuxYtDlp();
  return downloaded || TMP_YT_DLP;
}

// Pre-warm on startup
if (!isWindows) {
  ensureYtDlpReady().catch(() => {});
}

module.exports = {
  getFfmpegPath,
  getYtDlpPathSync,
  ensureYtDlpReady,
  BIN_DIR,
};
