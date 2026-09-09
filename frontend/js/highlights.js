/* highlights.js — Highlights explorer page logic */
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

  let currentUsername = '';

  // Fullscreen
  const fs          = document.getElementById('hl-story-fullscreen');
  const fsImg       = document.getElementById('hl-sv-img');
  const fsVideo     = document.getElementById('hl-sv-video');
  const fsClose     = document.getElementById('hl-sv-close');
  const fsDownload  = document.getElementById('hl-sv-download');

  // ─── Init from URL ──────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('u') && usernameInput) {
    usernameInput.value = params.get('u');
    loadHighlights(params.get('u'));
  }

  if (loadBtn) {
    loadBtn.addEventListener('click', () => {
      if (!usernameInput) return;
      const val = usernameInput.value.trim().replace(/^@/, '');
      if (!val) return;
      history.replaceState({}, '', `${window.location.pathname}?u=${encodeURIComponent(val)}`);
      loadHighlights(val);
    });
  }

  if (usernameInput) {
    usernameInput.addEventListener('keydown', e => { if (e.key === 'Enter' && loadBtn) loadBtn.click(); });
  }

  usernameInput.addEventListener('keydown', e => { if (e.key === 'Enter') loadBtn.click(); });

  async function loadHighlights(username) {
    currentUsername = username;
    setState('loading');
    try {
      const data = await API.getHighlights(username);
      const highlights = data.highlights || [];

      // Handle requiresLogin state
      if (data.requiresLogin) {
        setState('error');
        errorMsg.innerHTML = `
          <div style="text-align:center;padding:12px 0">
            <div style="font-size:42px;margin-bottom:12px">🔐</div>
            <div style="font-weight:700;font-size:17px;margin-bottom:8px;color:var(--text-primary)">
              ${data.isPrivate ? 'Private Profile Highlights' : 'Instagram Session Required'}
            </div>
            <div style="color:var(--text-muted);font-size:13px;line-height:1.6;max-width:440px;margin:0 auto">
              ${data.message || 'Highlights require an Instagram login session.'}
            </div>
            <div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
              <button id="openIgLoginBtn" class="btn btn-primary btn-sm" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
                <span>🌐</span> Open Instagram in Chrome to Login
              </button>
              <button id="reloadHlBtn" class="btn btn-secondary btn-sm" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
                <span>🔄</span> Reload Highlights
              </button>
              <a href="https://www.instagram.com/${username}/" target="_blank" rel="noopener" 
                 class="btn btn-ghost btn-sm" style="font-size:12px">View on Instagram ↗</a>
            </div>
            <div id="hlLoginStatusFeedback" style="margin-top:10px;font-size:12px;color:var(--brand-primary)"></div>
          </div>
        `;

        const openBtn = errorMsg.querySelector('#openIgLoginBtn');
        const reloadBtn = errorMsg.querySelector('#reloadHlBtn');
        const statusFeedback = errorMsg.querySelector('#hlLoginStatusFeedback');

        if (openBtn) {
          openBtn.addEventListener('click', async () => {
            openBtn.disabled = true;
            openBtn.innerHTML = '<span>⏳</span> Opening Chrome...';
            try {
              const res = await fetch('/api/auth/open-instagram-login', { method: 'POST' });
              const j = await res.json();
              if (j.success) {
                statusFeedback.textContent = '✅ Instagram opened in Chrome! Log in there, then click Reload Highlights.';
                openBtn.innerHTML = '<span>✓</span> Opened in Chrome';
              } else {
                statusFeedback.textContent = 'Please open your Chrome and log into instagram.com manually.';
                openBtn.disabled = false;
                openBtn.innerHTML = '<span>🌐</span> Open Instagram in Chrome';
              }
            } catch (_) {
              statusFeedback.textContent = 'Please log into instagram.com in Chrome, then reload.';
              openBtn.disabled = false;
            }
          });
        }

        if (reloadBtn) {
          reloadBtn.addEventListener('click', () => {
            loadHighlights(username);
          });
        }

        return;
      }

      if (!highlights.length) {
        setState('error');
        errorMsg.textContent = data.message || 'No highlights found for this profile.';
        return;
      }

      renderCovers(highlights, username);
      setState('covers');
      if (profileTitle) profileTitle.textContent = `@${username}'s Highlights (${highlights.length})`;

      // Auto-open if highlight id in params
      const params = new URLSearchParams(window.location.search);
      if (params.get('id')) {
        const found = highlights.find(h => h.id === params.get('id'));
        if (found) openHighlight(found);
      }
    } catch (err) {
      setState('error');
      if (errorMsg) errorMsg.textContent = err.message || 'Failed to load highlights.';
    }
  }

  function renderCovers(highlights, username) {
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
      item.addEventListener('click', () => openHighlight(h));
      item.addEventListener('keydown', e => { if (e.key === 'Enter') openHighlight(h); });
      coversDiv.appendChild(item);
    });
  }

  async function openHighlight(highlight) {
    if (hlTitle) hlTitle.textContent = `⭐ ${highlight.title}`;
    if (hlCount) hlCount.textContent = `${highlight.itemCount || '?'} stories`;
    if (coversWrap) coversWrap.classList.add('hidden');
    if (viewer) {
      viewer.classList.remove('hidden');
      viewer.style.display = 'block';
    }
    if (storiesLoading) storiesLoading.classList.remove('hidden');
    if (storiesList) storiesList.innerHTML = '';

    try {
      const data = await API.getHighlightItems(highlight.id);
      const stories = data.stories || [];
      if (storiesLoading) storiesLoading.classList.add('hidden');
      renderHighlightStories(stories, highlight.title);
    } catch (err) {
      if (storiesLoading) storiesLoading.classList.add('hidden');
      if (storiesList) storiesList.innerHTML = `<p style="color:var(--accent-red)">Failed to load stories: ${err.message}</p>`;
    }
  }

  function renderHighlightStories(stories, hlName) {
    if (!stories.length) {
      storiesList.innerHTML = '<div class="empty-state"><div class="empty-icon">📭</div><div class="empty-title">No Stories</div></div>';
      return;
    }

    stories.forEach((story, i) => {
      const thumb = document.createElement('div');
      thumb.className = 'hl-story-thumb animate-fadeInUp';
      thumb.style.animationDelay = `${i * 0.04}s`;
      thumb.setAttribute('role', 'button');
      thumb.setAttribute('tabindex', '0');
      thumb.innerHTML = `
        <img class="hl-story-thumb-img" src="${story.thumbnailUrl || ''}" alt="Story ${i+1}" loading="lazy" onerror="this.style.display='none'" />
        <div class="hl-story-footer">
          <button class="btn btn-primary btn-sm" style="flex:1;font-size:11px" data-i="${i}">▶ View</button>
          <button class="btn btn-ghost btn-sm" style="font-size:11px" data-dl="${i}">⬇️</button>
        </div>
      `;

      thumb.querySelector('[data-i]').addEventListener('click', (e) => {
        e.stopPropagation();
        openFullscreen(story, i, hlName);
      });
      thumb.querySelector('[data-dl]').addEventListener('click', (e) => {
        e.stopPropagation();
        DownloadManager.download(story.url, `${currentUsername}_hl_${hlName}_${i+1}`, { type: 'highlight', username: currentUsername });
      });
      storiesList.appendChild(thumb);
    });
  }

  backBtn.addEventListener('click', () => {
    viewer.classList.add('hidden');
    coversWrap.classList.remove('hidden');
  });

  // ─── Fullscreen Viewer ───────────────────────────────────────
  function openFullscreen(story, index, hlName) {
    fsImg.src = '';
    fsVideo.src = '';
    fsImg.style.display = 'none';
    fsVideo.style.display = 'none';

    if (story.isVideo && story.url) {
      fsVideo.src = story.url;
      fsVideo.load();
      fsVideo.play().catch(() => {});
      fsVideo.style.display = 'block';
    } else {
      fsImg.src = story.url || story.thumbnailUrl;
      fsImg.style.display = 'block';
    }

    fsDownload.onclick = () => {
      DownloadManager.download(story.url, `${currentUsername}_hl_${hlName}_${index+1}`, { type: 'highlight', username: currentUsername });
    };

    fs.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  if (backBtn) {
    backBtn.addEventListener('click', () => {
      setState('covers');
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

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && fs && fs.style.display !== 'none' && fsClose) fsClose.click();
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
  setState('initial');
});
