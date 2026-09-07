/**
 * ═══════════════════════════════════════════════════════════════
 * analyticsService.js — Real-Time Telemetry & System Analytics
 * Persistent tracking for downloads, platforms, formats, activity,
 * and system performance without any mock or random data.
 * ═══════════════════════════════════════════════════════════════
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const cdpScraper = require('./cdpScraper');
const { getYtDlpPathSync, getFfmpegPath } = require('../utils/binManager');

const DATA_DIR = path.join(__dirname, '..', 'data');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const TEMP_DIR = path.join(__dirname, '..', 'temp_downloads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ─── Default Clean Initial State (100% Real Live Telemetry, Zero Fake Data) ───
function generateInitialAnalytics() {
  const todayStr = new Date().toISOString().split('T')[0];

  return {
    summary: {
      totalDownloads: 0,
      totalViews: 0,
      todayDownloads: 0,
      todayViews: 0,
      lastUpdated: new Date().toISOString()
    },
    platforms: {
      instagram: 0,
      youtube: 0,
      tiktok: 0,
      facebook: 0,
      twitter: 0,
      pinterest: 0
    },
    formats: {
      mp4: 0,
      mp3: 0,
      jpg: 0,
      carousel: 0
    },
    dailyStats: [
      {
        date: todayStr,
        downloads: 0,
        views: 0,
        instagram: 0,
        youtube: 0,
        tiktok: 0,
        facebook: 0,
        twitter: 0,
        pinterest: 0
      }
    ],
    recentActivity: []
  };
}

// ─── Analytics File Helpers ───────────────────────────────────────────────────
function loadAnalytics() {
  try {
    if (fs.existsSync(ANALYTICS_FILE)) {
      const data = JSON.parse(fs.readFileSync(ANALYTICS_FILE, 'utf-8'));
      if (data && data.summary && data.platforms && Array.isArray(data.dailyStats)) {
        return data;
      }
    }
  } catch (err) {
    console.warn('[Analytics] Corrupted analytics file, resetting:', err.message);
  }

  const initial = generateInitialAnalytics();
  saveAnalytics(initial);
  return initial;
}

function saveAnalytics(data) {
  try {
    fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Analytics] Failed to save analytics data:', err.message);
  }
}

// ─── Settings File Helpers ────────────────────────────────────────────────────
function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
    }
  } catch (_) {}

  const defaults = {
    adsenseEnabled: false,
    adsensePublisherId: 'ca-pub-XXXXXXXXXX',
    maintenanceMode: false,
    rateLimitPerMin: 30,
    allowedPlatforms: {
      instagram: true,
      youtube: true,
      tiktok: true,
      facebook: true,
      twitter: true,
      pinterest: true
    },
    lastUpdated: new Date().toISOString()
  };
  saveSettings(defaults);
  return defaults;
}

function saveSettings(settings) {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Analytics] Failed to save settings:', err.message);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Record a real download event
 */
function recordDownload({ platform = 'instagram', type = 'video', format = 'mp4', title = '', success = true, durationMs = 0 }) {
  const store = loadAnalytics();
  const todayStr = new Date().toISOString().split('T')[0];

  // 1. Increment summary counters
  store.summary.totalDownloads = (store.summary.totalDownloads || 0) + 1;
  store.summary.todayDownloads = (store.summary.todayDownloads || 0) + 1;
  store.summary.lastUpdated = new Date().toISOString();

  // 2. Increment platform counter
  const cleanPlatform = String(platform).toLowerCase().replace(/[^a-z]/g, '');
  const platKey = ['instagram', 'youtube', 'tiktok', 'facebook', 'twitter', 'pinterest'].includes(cleanPlatform)
    ? cleanPlatform
    : 'instagram';
  store.platforms[platKey] = (store.platforms[platKey] || 0) + 1;

  // 3. Increment format counter
  const cleanFormat = String(format).toLowerCase().replace(/[^a-z0-9]/g, '');
  const fmtKey = ['mp4', 'mp3', 'jpg', 'carousel'].includes(cleanFormat) ? cleanFormat : 'mp4';
  store.formats[fmtKey] = (store.formats[fmtKey] || 0) + 1;

  // 4. Update daily stats
  let todayRecord = store.dailyStats.find(d => d.date === todayStr);
  if (!todayRecord) {
    todayRecord = {
      date: todayStr,
      downloads: 0,
      views: 0,
      instagram: 0,
      youtube: 0,
      tiktok: 0,
      facebook: 0,
      twitter: 0,
      pinterest: 0
    };
    store.dailyStats.push(todayRecord);
    // Keep max 60 days
    if (store.dailyStats.length > 60) {
      store.dailyStats.shift();
    }
  }

  todayRecord.downloads = (todayRecord.downloads || 0) + 1;
  todayRecord[platKey] = (todayRecord[platKey] || 0) + 1;

  // 5. Append to recent activity
  const activityItem = {
    id: 'act_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    timestamp: new Date().toISOString(),
    platform: platKey,
    type: type || 'video',
    format: fmtKey,
    title: title || `${platKey.toUpperCase()} Download`,
    status: success ? 'success' : 'error',
    durationMs: durationMs || 0
  };

  if (!Array.isArray(store.recentActivity)) {
    store.recentActivity = [];
  }
  store.recentActivity.unshift(activityItem);
  if (store.recentActivity.length > 50) {
    store.recentActivity.pop();
  }

  saveAnalytics(store);
  return activityItem;
}

/**
 * Record a real page view event
 */
function recordPageView({ path = '/' } = {}) {
  const store = loadAnalytics();
  const todayStr = new Date().toISOString().split('T')[0];

  store.summary.totalViews = (store.summary.totalViews || 0) + 1;
  store.summary.todayViews = (store.summary.todayViews || 0) + 1;
  store.summary.lastUpdated = new Date().toISOString();

  let todayRecord = store.dailyStats.find(d => d.date === todayStr);
  if (!todayRecord) {
    todayRecord = {
      date: todayStr,
      downloads: 0,
      views: 0,
      instagram: 0,
      youtube: 0,
      tiktok: 0,
      facebook: 0,
      twitter: 0,
      pinterest: 0
    };
    store.dailyStats.push(todayRecord);
  }
  todayRecord.views = (todayRecord.views || 0) + 1;

  saveAnalytics(store);
}

/**
 * Get overview stats
 */
function getOverview() {
  const store = loadAnalytics();
  return {
    summary: store.summary,
    platforms: store.platforms,
    formats: store.formats
  };
}

/**
 * Get daily trends (last N days)
 */
function getDailyTrends(days = 30) {
  const store = loadAnalytics();
  const limit = Math.min(Math.max(parseInt(days) || 30, 7), 60);
  const result = [];
  const today = new Date();

  for (let i = limit - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    const existing = (store.dailyStats || []).find(item => item.date === dateStr);
    if (existing) {
      result.push(existing);
    } else {
      result.push({
        date: dateStr,
        downloads: 0,
        views: 0,
        instagram: 0,
        youtube: 0,
        tiktok: 0,
        facebook: 0,
        twitter: 0,
        pinterest: 0
      });
    }
  }
  return result;
}

/**
 * Get recent activity feed
 */
function getRecentActivity(limit = 25) {
  const store = loadAnalytics();
  const max = Math.min(parseInt(limit) || 25, 50);
  return (store.recentActivity || []).slice(0, max);
}

/**
 * Get system performance & diagnostics
 */
async function getSystemMetrics() {
  const mem = process.memoryUsage();
  const freeMemBytes = os.freemem();
  const totalMemBytes = os.totalmem();
  const usedMemPercent = Math.round(((totalMemBytes - freeMemBytes) / totalMemBytes) * 100);

  // Check Chrome CDP status
  const isCdpOnline = await cdpScraper.isCdpAvailable();

  // Check yt-dlp binary
  let ytdlpStatus = 'Ready';
  try {
    const bin = getYtDlpPathSync();
    ytdlpStatus = fs.existsSync(bin) ? 'Installed & Ready' : 'Initializing';
  } catch (_) {
    ytdlpStatus = 'Downloading';
  }

  // Check ffmpeg binary
  let ffmpegStatus = 'Ready';
  try {
    const ffbin = getFfmpegPath();
    ffmpegStatus = fs.existsSync(ffbin) ? 'Installed & Ready' : 'Not Found';
  } catch (_) {
    ffmpegStatus = 'Error';
  }

  // Calculate temp downloads disk usage
  let tempFilesCount = 0;
  let tempFilesSizeBytes = 0;
  if (fs.existsSync(TEMP_DIR)) {
    try {
      const files = fs.readdirSync(TEMP_DIR);
      tempFilesCount = files.length;
      for (const f of files) {
        try {
          const s = fs.statSync(path.join(TEMP_DIR, f));
          tempFilesSizeBytes += s.size;
        } catch (_) {}
      }
    } catch (_) {}
  }

  // Check cookies file status
  const cookiesPath = path.join(__dirname, '..', 'cookies.txt');
  let cookiesCount = 0;
  let cookiesValid = false;
  if (fs.existsSync(cookiesPath)) {
    try {
      const txt = fs.readFileSync(cookiesPath, 'utf-8');
      const lines = txt.split('\n').filter(l => l && !l.startsWith('#'));
      cookiesCount = lines.length;
      cookiesValid = cookiesCount > 0;
    } catch (_) {}
  }

  return {
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    memory: {
      heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
      rssMB: Math.round(mem.rss / 1024 / 1024),
      systemUsedPercent: usedMemPercent
    },
    engine: {
      cdpOnline: isCdpOnline,
      ytdlpStatus,
      ffmpegStatus,
      cookiesValid,
      cookiesCount
    },
    storage: {
      tempFilesCount,
      tempSizeMB: (tempFilesSizeBytes / 1024 / 1024).toFixed(2)
    }
  };
}

/**
 * Purge stale temp download files
 */
function cleanTempFiles() {
  if (!fs.existsSync(TEMP_DIR)) return { deletedCount: 0, freedBytes: 0 };

  let deletedCount = 0;
  let freedBytes = 0;

  try {
    const files = fs.readdirSync(TEMP_DIR);
    for (const f of files) {
      const p = path.join(TEMP_DIR, f);
      try {
        const stat = fs.statSync(p);
        freedBytes += stat.size;
        fs.unlinkSync(p);
        deletedCount++;
      } catch (_) {}
    }
  } catch (err) {
    console.error('[Analytics] Clean temp error:', err.message);
  }

  return {
    deletedCount,
    freedMB: (freedBytes / 1024 / 1024).toFixed(2)
  };
}

module.exports = {
  recordDownload,
  recordPageView,
  getOverview,
  getDailyTrends,
  getRecentActivity,
  getSystemMetrics,
  cleanTempFiles,
  getSettings: loadSettings,
  updateSettings: saveSettings
};
