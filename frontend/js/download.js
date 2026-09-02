/* ═══════════════════════════════════════════════════════════════
   MediaVault — download.js
   Download manager with progress, toast feedback, and history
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

    // Show downloading toast
    showToast('Downloading... Please wait', 'download', 8000);
    this.active++;

    try {
      const { blob, filename: finalName } = await API.download(mediaUrl, filename);

      // Create a blob URL and trigger download
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = finalName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);

      showToast('Download complete! 🎉', 'success');

      // Save to history if logged in
      if (Auth.isLoggedIn() && historyData) {
        try {
          await API.addToHistory({
            ...historyData,
            filename: finalName,
            mediaUrl,
          });
        } catch { /* Non-critical */ }
      }

      // Also save to localStorage for quick history
      this.saveToLocalHistory({ ...historyData, filename: finalName, mediaUrl, downloadedAt: new Date().toISOString() });

    } catch (error) {
      showToast(error.message || 'Download failed. Try again.', 'error');
      console.error('[Download]', error);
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
