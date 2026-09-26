/* ═══════════════════════════════════════════════════════════════
   highlights.js — Highlights explorer page logic
   Calls /api/highlights/:username  →  renders covers + stories
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const usernameInput = document.getElementById('hl-username-input');
  const loadBtn       = document.getElementById('get-hl-btn');
  const loadingDiv    = document.getElementById('hl-loading');
  const coversWrap    = document.getElementById('hl-result');
  const coversDiv     = document.getElementById('hl-tray');
  const viewer        = document.getElementById('hl-stories-section');
  const backBtn       = document.getElementById('hl-back-btn');
  const hlTitle       = document.getElementById('hl-active-title');
  const storiesLoading= document.getElementById('hl-stories-loading');
  const storiesGrid   = document.getElementById('hl-stories-grid');
  const errorDiv      = document.getElementById('hl-error');
  const errorMsg      = document.getElementById('hl-error-msg');
  const initialDiv    = document.getElementById('hl-initial');

  // Fullscreen viewer
  const fsOverlay   = document.getElementById('hl-fs-overlay');
  const fsImg       = document.getElementById('hl-fs-img');
  const fsVideo     = document.getElementById('hl-fs-video');
  const fsClose     = document.getElementById('hl-fs-close');
  const fsDownload  = document.getElementById('hl-fs-download');

  let currentUsername = '';
  let currentMedia = null;

  // ─── URL params ──────────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('u') && usernameInput) {
    usernameInput.value = params.get('u');
    loadHighlights(params.get('u'));
  }

  if (loadBtn) {
    loadBtn.addEventListener('click', () => {
      const val = (usernameInput ? usernameInput.value : '').trim().replace(/^@/, '');
      if (!val) return;
      currentUsername = val;
      history.replaceState({}, '', `${window.location.pathname}?u=${encodeURIComponent(val)}`);
      loadHighlights(val);
    });
  }

  if (usernameInput) {
    usernameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && loadBtn) loadBtn.click();
    });
  }

  // ─── Load Highlights Tray ────────────────────────────────────
  async function loadHighlights(username) {
    currentUsername = username;
    setState('loading');
    try {
      const data = await API.getHighlights(username);

      if (!data.success || !data.highlights || data.highlights.length === 0) {
        setState('error');
        if (errorMsg) errorMsg.innerHTML = `
          <div style="text-align:center;padding:16px 0">
            <div style="font-size:36px;margin-bottom:10px">📂</div>
            <div style="font-weight:700;font-size:15px;margin-bottom:6px;color:var(--text-primary)">
              No highlights found
            </div>
            <div style="color:var(--text-muted);font-size:13px;">
              ${data.error || '@' + username + ' has no public highlights or the account is private.'}
            </div>
          </div>`;
        return;
      }

      renderCovers(data.highlights, username);
      setState('covers');

    } catch (err) {
      const errData = err.data || {};
      const code = errData.code || '';
      setState('error');

      let html = '';
      if (code === 'LOGIN_REQUIRED' || err.status === 401) {
        html = `
          <div style="text-align:center;padding:16px 0">
            <div style="font-size:42px;margin-bottom:12px">🔐</div>
            <div style="font-weight:700;font-size:16px;margin-bottom:8px;color:var(--text-primary)">
              Instagram Session Required
            </div>
            <div style="color:var(--text-muted);font-size:13px;line-height:1.6;max-width:440px;margin:0 auto">
              ${errData.message || 'Highlights require an authenticated Instagram session.'}
            </div>
          </div>`;
      } else if (code === 'ACCOUNT_RESTRICTED' || errData.isPrivate) {
        html = `<div style="text-align:center;padding:16px 0">
          <div style="font-size:36px;margin-bottom:10px">🔒</div>
          <div style="font-weight:700;font-size:15px;color:var(--text-primary)">Private Account</div>
          <div style="color:var(--text-muted);font-size:13px;margin-top:6px;">@${username} is private. Highlights cannot be viewed.</div>
        </div>`;
      } else if (code === 'NOT_FOUND') {
        html = `<div style="text-align:center;padding:16px 0">
          <div style="font-size:36px;margin-bottom:10px">🔍</div>
          <div style="font-weight:700;font-size:15px;color:var(--text-primary)">Account Not Found</div>
          <div style="color:var(--text-muted);font-size:13px;margin-top:6px;">@${username} does not exist or has no public highlights.</div>
        </div>`;
      } else {
        html = `<div style="text-align:center;padding:16px 0">
          <div style="font-size:36px;margin-bottom:10px">❌</div>
          <div style="font-weight:700;font-size:15px;color:var(--text-primary)">Could Not Load Highlights</div>
          <div style="color:var(--text-muted);font-size:13px;margin-top:6px;">${err.message || 'Please try again later.'}</div>
        </div>`;
      }
      if (errorMsg) errorMsg.innerHTML = html;
    }
  }

  // ─── Render highlight covers ─────────────────────────────────
  function renderCovers(highlights, username) {
    if (!coversDiv) return;
    coversDiv.innerHTML = '';
    highlights.forEach((h, i) => {
      const item = document.createElement('div');
      item.className = 'hl-cover-item animate-fadeInUp';
      item.style.animationDelay = `${i * 0.05}s`;
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', `Highlight: ${h.title}`);

      item.innerHTML = `
        <div class="hl-cover-ring">
          <img class="hl-cover-img" src="${h.coverUrl || ''}" alt="${h.title || 'Highlight'}"
            loading="lazy" onerror="this.style.opacity='0.3'" />
        </div>
        <div class="hl-cover-label">${h.title || 'Highlight'}</div>
        ${h.itemCount ? `<div class="hl-cover-count">${h.itemCount} stories</div>` : ''}
      `;

      item.addEventListener('click', () => openHighlight(h));
      item.addEventListener('keydown', (e) => { if (e.key === 'Enter') openHighlight(h); });
      coversDiv.appendChild(item);
    });
  }

  // ─── Open Highlight → load stories ──────────────────────────
  async function openHighlight(h) {
    if (!viewer) return;
    if (hlTitle) hlTitle.textContent = h.title || 'Highlight';

    // Show viewer, hide covers
    if (coversWrap) coversWrap.classList.add('hidden');
    viewer.classList.remove('hidden');
    if (storiesGrid) storiesGrid.innerHTML = '';
    if (storiesLoading) storiesLoading.classList.remove('hidden');

    try {
      const data = await API.getHighlightItems(h.id);

      if (storiesLoading) storiesLoading.classList.add('hidden');

      const items = data.stories || [];
      if (!data.success || items.length === 0) {
        if (storiesGrid) storiesGrid.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-muted);font-size:13px;">
            ${data.code === 'LOGIN_REQUIRED' ? '🔐 Authenticated session required to view highlight items.' : 'No media found in this highlight.'}
          </div>`;
        return;
      }

      renderHighlightItems(items, h.title || 'highlight');

    } catch (err) {
      if (storiesLoading) storiesLoading.classList.add('hidden');
      const errData = err.data || {};
      const msg = errData.code === 'LOGIN_REQUIRED'
        ? '🔐 Authenticated session required to view highlight items.'
        : (err.message || 'Failed to load highlight items.');
      if (storiesGrid) storiesGrid.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-muted);font-size:13px;">${msg}</div>`;
    }
  }

  // ─── Render stories inside a highlight ──────────────────────
  function renderHighlightItems(items, hlName) {
    if (!storiesGrid) return;
    storiesGrid.innerHTML = '';

    items.forEach((item, i) => {
      const card = document.createElement('div');
      card.className = 'hl-story-card animate-fadeInUp';
      card.style.animationDelay = `${i * 0.04}s`;

      const thumb = item.thumbnailUrl || item.url || '';
      const isVideo = item.isVideo || item.type === 'video';

      card.innerHTML = `
        <div class="hl-story-thumb">
          <img src="${thumb}" alt="Story ${i+1}" loading="lazy" onerror="this.style.display='none'" />
          <div class="hl-story-badge">${isVideo ? '🎥' : '📷'}</div>
        </div>
        <div class="hl-story-footer">
          <button class="btn btn-primary btn-sm hl-view-btn" style="font-size:11px;flex:1" data-idx="${i}">▶ View</button>
          <button class="btn btn-ghost btn-sm hl-dl-btn" style="font-size:11px" data-idx="${i}">⬇️</button>
        </div>
      `;

      card.querySelector('.hl-view-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        openFullscreen(item, hlName, i);
      });
      card.querySelector('.hl-dl-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        downloadItem(item, hlName, i);
      });

      storiesGrid.appendChild(card);
    });
  }

  // ─── Fullscreen viewer ───────────────────────────────────────
  function openFullscreen(item, hlName, idx) {
    currentMedia = item;
    if (!fsOverlay) {
      // Fallback: just download
      downloadItem(item, hlName, idx);
      return;
    }

    const isVideo = item.isVideo || item.type === 'video';
    if (fsImg)   { fsImg.classList.add('hidden'); fsImg.src = ''; }
    if (fsVideo) { fsVideo.classList.add('hidden'); fsVideo.src = ''; fsVideo.pause(); }

    if (isVideo && fsVideo) {
      fsVideo.src = item.url;
      fsVideo.load();
      fsVideo.play().catch(() => {});
      fsVideo.classList.remove('hidden');
    } else if (fsImg) {
      fsImg.src = item.url || item.thumbnailUrl;
      fsImg.classList.remove('hidden');
    }

    if (fsDownload) {
      fsDownload.onclick = () => downloadItem(item, hlName, idx);
    }

    fsOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  function closeFullscreen() {
    if (fsOverlay) fsOverlay.style.display = 'none';
    if (fsVideo)  { fsVideo.pause(); fsVideo.src = ''; }
    if (fsImg)    { fsImg.src = ''; }
    document.body.style.overflow = '';
  }

  if (fsClose) fsClose.addEventListener('click', closeFullscreen);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fsOverlay && fsOverlay.style.display !== 'none') closeFullscreen();
  });

  // ─── Download item ───────────────────────────────────────────
  function downloadItem(item, hlName, idx) {
    const url = item.url || item.mediaUrl;
    if (!url) return;
    const ext = (item.isVideo || item.type === 'video') ? 'mp4' : 'jpg';
    const filename = `${currentUsername}_highlight_${hlName}_${idx + 1}.${ext}`;
    if (window.DownloadManager) {
      DownloadManager.download(url, filename, { type: 'highlight', username: currentUsername });
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }

  // ─── Back button ─────────────────────────────────────────────
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      if (viewer) viewer.classList.add('hidden');
      if (coversWrap) {
        coversWrap.classList.remove('hidden');
        setState('covers');
      }
    });
  }

  // ─── State management ────────────────────────────────────────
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

  setState('initial');
});
