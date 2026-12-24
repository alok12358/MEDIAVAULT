/* ═══════════════════════════════════════════════════════════════
   MediaVault — download.js
   Download manager with mobile streaming support, toast feedback, and history
   ═══════════════════════════════════════════════════════════════ */

// ─── Toast System ──────────────────────────────────────────────
function showToast(message, type = 'info', duration = 4000) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️', download: '⬇️' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
    <span class="toast-message">${message}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

window.showToast = showToast;

// ─── Download Manager ──────────────────────────────────────────
const DownloadManager = {
  active: 0,

  async download(mediaUrl, filename, historyData = null) {
    if (!mediaUrl) {
      showToast('No media URL provided', 'error');
      return;
    }

    const cleanFilename = (filename || `mediavault_${Date.now()}`).replace(/[^\w.-]/g, '_');
    showToast('Download started! 🚀', 'download', 5000);
    this.active++;

    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 768;

    try {
      if (isMobile) {
        // Mobile-optimized direct stream download (prevents high RAM usage)
        const downloadEndpoint = `/api/download?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(cleanFilename)}`;
        const a = document.createElement('a');
        a.href = downloadEndpoint;
        a.download = cleanFilename.endsWith('.mp4') ? cleanFilename : `${cleanFilename}.mp4`;
        a.target = '_blank';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        // Desktop fetch & blob download
        const { blob, filename: finalName } = await API.download(mediaUrl, cleanFilename);
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = finalName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      }

      showToast('Download complete! 🎉', 'success');

      // Save to history if logged in
      if (Auth.isLoggedIn() && historyData) {
        try {
          await API.addToHistory({
            ...historyData,
            filename: cleanFilename,
            mediaUrl,
          });
        } catch { /* Non-critical */ }
      }

      // Save to local storage history
      this.saveToLocalHistory({
        ...historyData,
        filename: cleanFilename,
        mediaUrl,
        downloadedAt: new Date().toISOString()
      });

    } catch (error) {
      showToast(error.message || 'Download failed. Retrying direct stream…', 'warning');
      console.error('[Download fallback]', error);
      // Fallback: direct anchor link
      const fallbackUrl = `/api/download?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(cleanFilename)}`;
      window.open(fallbackUrl, '_blank');
    } finally {
      this.active--;
    }
  },

  saveToLocalHistory(entry) {
    try {
      const history = JSON.parse(localStorage.getItem('mv_history') || '[]');
      history.unshift(entry);
      localStorage.setItem('mv_history', JSON.stringify(history.slice(0, 50)));
    } catch { /* ignore */ }
  },

  getLocalHistory() {
    try {
      return JSON.parse(localStorage.getItem('mv_history') || '[]');
    } catch {
      return [];
    }
  },

  clearLocalHistory() {
    localStorage.removeItem('mv_history');
  },
};

window.DownloadManager = DownloadManager;

// ─── Format Helpers ────────────────────────────────────────────
// Accept usernames and single-segment Instagram profile links only.
window.instagramProfileUsername = function(value) {
  const input = value.trim();
  if (/^(?:(?:www|m)\.)?instagram\.com$/i.test(input)) return '';
  const link = input.match(/^(?:https?:\/\/)?(?:(?:www|m)\.)?instagram\.com\/([a-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
  if (link && /^(accounts|direct|explore|p|reel|reels|share|stories|tv)$/i.test(link[1])) return '';
  const name = link ? link[1] : input.replace(/^@/, '');
  return /^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/i.test(name) && !name.includes('..') ? name : '';
};

window.formatNumber = function(num) {
  if (!num) return '0';
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1) + 'M';
  if (num >= 1_000)     return (num / 1_000).toFixed(1) + 'K';
  return num.toString();
};

window.formatDate = function(ts) {
  if (!ts) return '';
  const d = new Date(typeof ts === 'number' ? ts * 1000 : ts);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

window.formatDuration = function(secs) {
  if (!secs) return '';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

// ─── Recent Searches ───────────────────────────────────────────
window.RecentSearches = {
  KEY: 'mv_searches',
  MAX: 8,

  get() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || '[]'); }
    catch { return []; }
  },

  add(username) {
    const searches = this.get().filter(s => s !== username);
    searches.unshift(username);
    localStorage.setItem(this.KEY, JSON.stringify(searches.slice(0, this.MAX)));
  },

  remove(username) {
    const searches = this.get().filter(s => s !== username);
    localStorage.setItem(this.KEY, JSON.stringify(searches));
  },

  clear() { localStorage.removeItem(this.KEY); },
};
