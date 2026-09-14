/* ═══════════════════════════════════════════════════════════════
   highlights.js — Highlights explorer page logic
   STATUS: DEFERRED
   NOTE: Instagram Highlights support is deferred pending a legitimate
   production-capable upstream architecture/API.
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const usernameInput = document.getElementById('hl-username-input') || document.getElementById('highlights-username-input');
  const loadBtn       = document.getElementById('load-highlights-btn') || document.getElementById('get-hl-btn');
  const loadingDiv    = document.getElementById('hl-loading');
  const coversWrap    = document.getElementById('hl-covers-wrap') || document.getElementById('hl-result');
  const coversDiv     = document.getElementById('hl-covers') || document.getElementById('hl-tray');
  const viewer        = document.getElementById('hl-viewer') || document.getElementById('hl-stories-section');
  const backBtn       = document.getElementById('hl-back-btn');
  const hlTitle       = document.getElementById('hl-title') || document.getElementById('hl-active-title');
  const hlCount       = document.getElementById('hl-count');
  const storiesLoading= document.getElementById('hl-stories-loading');
  const storiesList   = document.getElementById('hl-stories-list') || document.getElementById('hl-stories-grid');
  const errorDiv      = document.getElementById('hl-error');
  const errorMsg      = document.getElementById('hl-error-msg');
  const initialDiv    = document.getElementById('hl-initial');
  const profileTitle  = document.getElementById('hl-profile-title');

  // Fullscreen elements (safely guarded)
  const fs          = document.getElementById('hl-story-fullscreen');
  const fsImg       = document.getElementById('hl-sv-img');
  const fsVideo     = document.getElementById('hl-sv-video');
  const fsClose     = document.getElementById('hl-sv-close');
  const fsDownload  = document.getElementById('hl-sv-download');

  let currentUsername = '';

  // ─── Display Maintenance / Deferred State ──────────────────
  function showMaintenanceState() {
    setState('error');
    if (errorMsg) {
      errorMsg.innerHTML = `
        <div style="text-align:center;padding:16px 8px">
          <div style="font-size:36px;margin-bottom:10px">⚠️</div>
          <div style="font-weight:700;font-size:16px;margin-bottom:8px;color:var(--text-primary)">
            Instagram Highlights Downloader is currently unavailable
          </div>
          <div style="color:var(--text-secondary);font-size:13px;line-height:1.6;max-width:460px;margin:0 auto 16px">
            Instagram Highlights access is undergoing technical maintenance due to upstream platform restrictions.
            Please use MediaVault's Instagram Reels Downloader or Instagram Video Downloader in the meantime.
          </div>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
            <a href="/instagram-reels-downloader" class="btn btn-primary btn-sm">🎥 Instagram Reels</a>
            <a href="/instagram-video-downloader" class="btn btn-secondary btn-sm">📸 Instagram Videos</a>
          </div>
        </div>
      `;
    }
  }

  // ─── Init from URL ──────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('u') && usernameInput) {
    usernameInput.value = params.get('u');
    showMaintenanceState();
  }

  if (loadBtn) {
    loadBtn.addEventListener('click', () => {
      showMaintenanceState();
    });
  }

  if (usernameInput) {
    usernameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (loadBtn) loadBtn.click();
        else showMaintenanceState();
      }
    });
  }

  if (backBtn) {
    backBtn.addEventListener('click', () => {
      if (viewer) viewer.classList.add('hidden');
      if (coversWrap) coversWrap.classList.remove('hidden');
    });
  }

  if (fsClose) {
    fsClose.addEventListener('click', () => {
      if (fs) fs.style.display = 'none';
      if (fsVideo) {
        fsVideo.pause();
        fsVideo.src = '';
      }
      document.body.style.overflow = '';
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fs && fs.style.display !== 'none' && fsClose) {
      fsClose.click();
    }
  });

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (coversWrap) coversWrap.classList.toggle('hidden', state !== 'covers');
    if (errorDiv)   errorDiv.classList.toggle('hidden', state !== 'error');
    if (initialDiv) initialDiv.classList.toggle('hidden', state !== 'initial');
    if (viewer && state !== 'viewer') viewer.classList.add('hidden');
    if (loadBtn) {
      loadBtn.classList.toggle('loading', state === 'loading');
      loadBtn.disabled = state === 'loading';
    }
    if (state === 'loading' && initialDiv) initialDiv.classList.add('hidden');
  }

  // ─────────────────────────────────────────────────────────────
  // PRESERVED UI FUNCTIONS FOR FUTURE REDESIGN
  // ─────────────────────────────────────────────────────────────
  window._legacyRenderCovers = function(highlights, username) {
    if (!coversDiv) return;
    coversDiv.innerHTML = '';
    highlights.forEach((h, i) => {
      const item = document.createElement('div');
      item.className = 'highlight-item';
      item.style.animationDelay = `${i * 0.06}s`;
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', `Highlight: ${h.title} (${h.itemCount} stories)`);
      item.innerHTML = `
        <div class="highlight-ring">
          <img class="highlight-cover" src="${h.coverUrl || ''}" alt="${h.title}" loading="lazy" onerror="this.src=''" />
        </div>
        <div class="highlight-label">${h.title || 'Highlight'}</div>
        <div style="font-size:10px;color:var(--text-muted)">${h.itemCount || '?'} stories</div>
      `;
      coversDiv.appendChild(item);
    });
  };
});
