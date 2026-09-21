document.addEventListener('DOMContentLoaded', () => {
  const usernameInput = document.getElementById('hl-username-input') || document.getElementById('highlights-username-input');
  const loadBtn = document.getElementById('load-highlights-btn') || document.getElementById('get-hl-btn');
  const loadingDiv = document.getElementById('hl-loading');
  const coversWrap = document.getElementById('hl-covers-wrap') || document.getElementById('hl-result');
  const coversDiv = document.getElementById('hl-covers') || document.getElementById('hl-tray');
  const viewer = document.getElementById('hl-viewer') || document.getElementById('hl-stories-section');
  const backBtn = document.getElementById('hl-back-btn');
  const hlTitle = document.getElementById('hl-title') || document.getElementById('hl-active-title');
  const hlCount = document.getElementById('hl-count');
  const storiesLoading = document.getElementById('hl-stories-loading');
  const storiesList = document.getElementById('hl-stories-list') || document.getElementById('hl-stories-grid');
  const errorDiv = document.getElementById('hl-error');
  const errorMsg = document.getElementById('hl-error-msg');
  const initialDiv = document.getElementById('hl-initial');
  const profileTitle = document.getElementById('hl-profile-title');

  const fs = document.getElementById('hl-story-fullscreen');
  const fsImg = document.getElementById('hl-sv-img');
  const fsVideo = document.getElementById('hl-sv-video');
  const fsClose = document.getElementById('hl-sv-close');
  const fsDownload = document.getElementById('hl-sv-download');
  const fsPrev = document.getElementById('hl-sv-prev');
  const fsNext = document.getElementById('hl-sv-next');

  let currentUsername = '';
  let currentHighlightTitle = '';
  let activeStories = [];
  let activeStoryIndex = 0;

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

  if (backBtn) {
    backBtn.addEventListener('click', () => {
      if (viewer) viewer.classList.add('hidden');
      if (coversWrap) coversWrap.classList.remove('hidden');
    });
  }

  if (fsClose) fsClose.addEventListener('click', closeStoryViewer);
  if (fsPrev) fsPrev.addEventListener('click', () => {
    if (activeStoryIndex > 0) {
      activeStoryIndex -= 1;
      renderFullscreenStory();
    }
  });
  if (fsNext) fsNext.addEventListener('click', () => {
    if (activeStoryIndex < activeStories.length - 1) {
      activeStoryIndex += 1;
      renderFullscreenStory();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!fs || fs.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeStoryViewer();
    if (e.key === 'ArrowLeft' && activeStoryIndex > 0) {
      activeStoryIndex -= 1;
      renderFullscreenStory();
    }
    if (e.key === 'ArrowRight' && activeStoryIndex < activeStories.length - 1) {
      activeStoryIndex += 1;
      renderFullscreenStory();
    }
  });

  async function loadHighlights(username) {
    currentUsername = username;
    setState('loading');
    try {
      const data = await API.getHighlights(username);
      const highlights = data.highlights || [];

      if (data.requiresLogin && !highlights.length) {
        setState('error');
        errorMsg.innerHTML = `
          <div style="text-align:center;padding:10px 0">
            <div style="font-size:40px;margin-bottom:8px">🔐</div>
            <div style="font-weight:700;font-size:16px;margin-bottom:8px;color:var(--text-primary)">
              ${data.isPrivate ? 'Private Profile Highlights' : 'Instagram Session Required'}
            </div>
            <div style="color:var(--text-muted);font-size:13px;line-height:1.6;max-width:440px;margin:0 auto">
              ${data.message || 'Highlights require an Instagram login session.'}
            </div>
            <div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
              <button id="openIgLoginBtnHl" class="btn btn-primary btn-sm" style="font-size:12px">🌐 Open Instagram Login</button>
              <button id="reloadHighlightsBtn" class="btn btn-secondary btn-sm" style="font-size:12px">🔄 Reload Highlights</button>
            </div>
            <div id="hlLoginStatusFeedback" style="margin-top:10px;font-size:12px;color:var(--brand-primary)"></div>
          </div>
        `;

        const openBtn = errorMsg.querySelector('#openIgLoginBtnHl');
        const reloadBtn = errorMsg.querySelector('#reloadHighlightsBtn');
        const statusFeedback = errorMsg.querySelector('#hlLoginStatusFeedback');

        if (openBtn) {
          openBtn.addEventListener('click', async () => {
            openBtn.disabled = true;
            openBtn.textContent = '⏳ Opening...';
            try {
              const res = await fetch('/api/auth/open-instagram-login', { method: 'POST' });
              const json = await res.json();
              if (json.success) {
                openBtn.textContent = '✓ Opened';
                statusFeedback.textContent = 'Instagram opened in Chrome. Login and reload highlights.';
              } else {
                openBtn.disabled = false;
                openBtn.textContent = '🌐 Open Instagram Login';
                statusFeedback.textContent = 'Please login manually on instagram.com and retry.';
              }
            } catch (_) {
              openBtn.disabled = false;
              openBtn.textContent = '🌐 Open Instagram Login';
              statusFeedback.textContent = 'Please login manually on instagram.com and retry.';
            }
          });
        }

        if (reloadBtn) {
          reloadBtn.addEventListener('click', () => loadHighlights(username));
        }
        return;
      }

      if (!highlights.length) {
        setState('error');
        errorMsg.textContent = data.message || 'No highlights found for this profile.';
        return;
      }

      renderHighlightCovers(highlights, username);
      if (profileTitle) profileTitle.textContent = `@${username}`;
      setState('covers');
    } catch (err) {
      setState('error');
      errorMsg.textContent = err.message || 'Failed to load highlights.';
    }
  }

  function renderHighlightCovers(highlights, username) {
    if (!coversDiv) return;
    coversDiv.innerHTML = '';

    highlights.forEach((h, i) => {
      const item = document.createElement('div');
      item.className = 'story-card animate-fadeInUp';
      item.style.animationDelay = `${i * 0.04}s`;
      item.innerHTML = `
        <div class="story-thumb">
          <img src="${h.coverUrl || ''}" alt="${h.title || 'Highlight'}" loading="lazy" onerror="this.style.display='none'" />
          <div class="story-thumb-badge">⭐</div>
        </div>
        <div class="story-card-footer">
          <div style="font-size:11px;color:var(--text-muted)">${h.itemCount || 0} stories</div>
          <button class="btn btn-primary btn-sm" style="width:100%;font-size:11px">Open Highlight</button>
        </div>
      `;

      item.querySelector('button').addEventListener('click', () => {
        loadHighlightItems(h, username);
      });
      coversDiv.appendChild(item);
    });
  }

  async function loadHighlightItems(highlight, username) {
    currentHighlightTitle = highlight.title || 'Highlight';
    if (hlTitle) hlTitle.textContent = currentHighlightTitle;
    if (viewer) viewer.classList.remove('hidden');
    if (coversWrap) coversWrap.classList.add('hidden');
    if (storiesLoading) storiesLoading.classList.remove('hidden');
    if (storiesList) storiesList.innerHTML = '';

    try {
      const data = await API.getHighlightItems(highlight.id);
      const stories = data.stories || [];
      if (storiesLoading) storiesLoading.classList.add('hidden');

      if (!stories.length) {
        if (storiesList) {
          storiesList.innerHTML = `<div class="error-state" style="margin-top:8px"><p>${data.message || 'No media found in this highlight.'}</p></div>`;
        }
        if (hlCount) hlCount.textContent = '0 stories';
        return;
      }

      if (hlCount) hlCount.textContent = `${stories.length} stor${stories.length === 1 ? 'y' : 'ies'}`;
      renderHighlightStories(stories, username);
    } catch (err) {
      if (storiesLoading) storiesLoading.classList.add('hidden');
      if (storiesList) {
        storiesList.innerHTML = `<div class="error-state" style="margin-top:8px"><p>${err.message || 'Failed to load highlight stories.'}</p></div>`;
      }
    }
  }

  function renderHighlightStories(stories, username) {
    if (!storiesList) return;
    storiesList.innerHTML = '';

    stories.forEach((story, i) => {
      const card = document.createElement('div');
      card.className = 'story-card animate-fadeInUp';
      card.style.animationDelay = `${i * 0.04}s`;
      card.innerHTML = `
        <div class="story-thumb">
          <img src="${story.thumbnailUrl || story.url || ''}" alt="Highlight story ${i + 1}" loading="lazy" onerror="this.style.display='none'" />
          <div class="story-thumb-badge">${story.isVideo ? '🎥' : '📷'}</div>
        </div>
        <div class="story-card-footer">
          <div style="font-size:11px;color:var(--text-muted)">Story ${i + 1}</div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-primary btn-sm" style="flex:1;font-size:11px" data-view="${i}">▶ View</button>
            <button class="btn btn-ghost btn-sm" style="font-size:11px" data-dl="${i}">⬇️</button>
          </div>
        </div>
      `;

      card.querySelector('[data-view]').addEventListener('click', () => openStoryViewer(stories, i, username));
      card.querySelector('[data-dl]').addEventListener('click', () => {
        DownloadManager.download(story.url, `${username}_${currentHighlightTitle}_${i + 1}`, { type: 'highlight', username });
      });

      storiesList.appendChild(card);
    });
  }

  function openStoryViewer(stories, index, username) {
    activeStories = stories || [];
    activeStoryIndex = index || 0;
    currentUsername = username || currentUsername;
    if (!fs) return;
    fs.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderFullscreenStory();
  }

  function renderFullscreenStory() {
    if (!fs || !activeStories[activeStoryIndex]) return;
    const story = activeStories[activeStoryIndex];

    if (fsImg) fsImg.classList.add('hidden');
    if (fsVideo) {
      fsVideo.classList.add('hidden');
      fsVideo.pause();
      fsVideo.src = '';
    }

    if (story.isVideo && story.url && fsVideo) {
      fsVideo.src = story.url;
      fsVideo.classList.remove('hidden');
      fsVideo.play().catch(() => {});
    } else if (fsImg) {
      fsImg.src = story.url || story.thumbnailUrl || '';
      fsImg.classList.remove('hidden');
    }

    if (fsDownload) {
      fsDownload.onclick = () => {
        DownloadManager.download(story.url, `${currentUsername}_${currentHighlightTitle}_${activeStoryIndex + 1}`, { type: 'highlight', username: currentUsername });
      };
    }
  }

  function closeStoryViewer() {
    if (fs) fs.classList.add('hidden');
    if (fsVideo) {
      fsVideo.pause();
      fsVideo.src = '';
    }
    document.body.style.overflow = '';
  }

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (coversWrap) coversWrap.classList.toggle('hidden', state !== 'covers');
    if (errorDiv) errorDiv.classList.toggle('hidden', state !== 'error');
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
