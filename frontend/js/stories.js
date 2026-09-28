/* stories.js — Story viewer with fullscreen slideshow */
document.addEventListener('DOMContentLoaded', () => {
  const usernameInput = document.getElementById('story-username-input') || document.getElementById('stories-username-input');
  const loadBtn       = document.getElementById('load-stories-btn') || document.getElementById('get-stories-btn');
  const loadingDiv    = document.getElementById('stories-loading');
  const wrapDiv       = document.getElementById('stories-wrap') || document.getElementById('stories-result');
  const storiesList   = document.getElementById('stories-list') || document.getElementById('stories-container');
  const storiesCount  = document.getElementById('stories-count');
  const errorDiv      = document.getElementById('stories-error');
  const errorMsg      = document.getElementById('stories-error-msg');
  const initialDiv    = document.getElementById('stories-initial');

  // Fullscreen
  const fullscreen    = document.getElementById('story-fullscreen');
  const progressBar   = document.getElementById('story-progress-bar');
  const svAvatar      = document.getElementById('sv-avatar');
  const svUsername    = document.getElementById('sv-username');
  const svTime        = document.getElementById('sv-time');
  const svImg         = document.getElementById('sv-img');
  const svVideo       = document.getElementById('sv-video');
  const svPrev        = document.getElementById('sv-prev');
  const svNext        = document.getElementById('sv-next');
  const svClose       = document.getElementById('sv-close');
  const svDownload    = document.getElementById('sv-download');

  let stories = [];
  let currentIndex = 0;
  let progressTimer = null;
  let currentUsername = '';

  // ─── Load from URL ──────────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('u') && usernameInput) {
    usernameInput.value = params.get('u');
    loadStories(params.get('u'));
  }

  if (loadBtn) {
    loadBtn.addEventListener('click', () => {
      if (!usernameInput) return;
      const val = usernameInput.value.trim().replace(/^@/, '');
      if (!val) return;
      currentUsername = val;
      history.replaceState({}, '', `${window.location.pathname}?u=${encodeURIComponent(val)}`);
      loadStories(val);
    });
  }

  if (usernameInput) {
    usernameInput.addEventListener('keydown', e => { if (e.key === 'Enter' && loadBtn) loadBtn.click(); });
  }

  async function loadStories(username) {
    currentUsername = username;
    setState('loading');
    try {
      const data = await API.getStories(username);
      stories = data.stories || [];

      // Handle requiresLogin state
      if (data.requiresLogin) {
        setState('error');
        errorMsg.innerHTML = `
          <div style="text-align:center;padding:12px 0">
            <div style="font-size:42px;margin-bottom:12px">🔐</div>
            <div style="font-weight:700;font-size:17px;margin-bottom:8px;color:var(--text-primary)">
              ${data.isPrivate ? 'Private Profile Stories' : 'Instagram Session Required'}
            </div>
            <div style="color:var(--text-muted);font-size:13px;line-height:1.6;max-width:440px;margin:0 auto">
              ${data.message || 'Stories require an Instagram login session.'}
            </div>
            <div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
              <button id="openIgLoginBtn" class="btn btn-primary btn-sm" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
                <span>🌐</span> Open Instagram in Chrome to Login
              </button>
              <button id="reloadStoriesBtn" class="btn btn-secondary btn-sm" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
                <span>🔄</span> Reload Stories
              </button>
              <a href="https://www.instagram.com/stories/${username}/" target="_blank" rel="noopener" 
                 class="btn btn-ghost btn-sm" style="font-size:12px">View on Instagram ↗</a>
            </div>
            <div id="loginStatusFeedback" style="margin-top:10px;font-size:12px;color:var(--brand-primary)"></div>
          </div>
        `;

        const openBtn = errorMsg.querySelector('#openIgLoginBtn');
        const reloadBtn = errorMsg.querySelector('#reloadStoriesBtn');
        const statusFeedback = errorMsg.querySelector('#loginStatusFeedback');

        if (openBtn) {
          openBtn.addEventListener('click', async () => {
            openBtn.disabled = true;
            openBtn.innerHTML = '<span>⏳</span> Opening Chrome...';
            try {
              const res = await fetch('/api/auth/open-instagram-login', { method: 'POST' });
              const j = await res.json();
              if (j.success) {
                statusFeedback.textContent = '✅ Instagram opened in Chrome! Log in there, then click Reload Stories.';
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
            loadStories(username);
          });
        }

        return;
      }

      if (!stories.length) {
        setState('error');
        errorMsg.textContent = data.message || 'No active stories found for this profile. They may be private or have no stories right now.';
        return;
      }

      renderStoriesGrid(stories, username);
      setState('content');
      if (storiesCount) storiesCount.textContent = `${stories.length} story${stories.length === 1 ? '' : 's'} found — Anonymous viewing`;

      // Auto-open if idx param
      const idxParam = params.get('idx');
      if (idxParam !== null) {
        openStory(stories, parseInt(idxParam) || 0, username);
      }

    } catch (err) {
      // Read structured error body from APIError.data (set by apiFetch on non-2xx responses)
      const errData = err.data || {};
      const code = errData.code || '';
      const requiresLogin = errData.requiresLogin || (err.status === 401);

      setState('error');
      if (requiresLogin || code === 'LOGIN_REQUIRED') {
        // Re-render the same login-required UI as the success path
        if (errorMsg) errorMsg.innerHTML = `
          <div style="text-align:center;padding:12px 0">
            <div style="font-size:42px;margin-bottom:12px">🔐</div>
            <div style="font-weight:700;font-size:17px;margin-bottom:8px;color:var(--text-primary)">
              Instagram Session Required
            </div>
            <div style="color:var(--text-muted);font-size:13px;line-height:1.6;max-width:440px;margin:0 auto">
              ${errData.message || 'Instagram stories require an authenticated session. Stories may be private or unavailable.'}
            </div>
            <div style="margin-top:16px;">
              <a href="https://www.instagram.com/stories/${currentUsername}/" target="_blank" rel="noopener"
                 class="btn btn-ghost btn-sm" style="font-size:12px">View on Instagram ↗</a>
            </div>
          </div>
        `;
      } else if (code === 'ACCOUNT_RESTRICTED' || code === 'PRIVATE_ACCOUNT' || errData.isPrivate) {
        if (errorMsg) errorMsg.textContent = `@${currentUsername} is a private account. Stories cannot be viewed.`;
      } else if (code === 'NOT_FOUND' || code === 'PROFILE_NOT_FOUND') {
        if (errorMsg) errorMsg.textContent = `Account @${currentUsername} was not found on Instagram.`;
      } else if (code === 'NO_STORIES') {
        if (errorMsg) errorMsg.textContent = `No active public stories found for @${currentUsername}. Stories expire after 24 hours.`;
      } else if (code === 'RATE_LIMITED' || err.status === 429) {
        if (errorMsg) errorMsg.textContent = 'Too many requests. Please wait a moment and try again.';
      } else {
        if (errorMsg) errorMsg.textContent = err.message || 'Failed to load stories. Please try again.';
      }
    }
  }

  function renderStoriesGrid(stories, username) {
    if (!storiesList) return;
    storiesList.innerHTML = '';
    stories.forEach((story, i) => {
      const card = document.createElement('div');
      card.className = 'story-card animate-fadeInUp';
      card.style.animationDelay = `${i * 0.04}s`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Story ${i+1}: ${story.isVideo ? 'video' : 'image'}`);

      card.innerHTML = `
        <div class="story-thumb">
          <img src="${story.thumbnailUrl || story.url || ''}" alt="Story ${i+1}"
            loading="lazy"
            onerror="this.style.display='none'"
            style="transition:transform var(--transition-slow)"
          />
          <div class="story-thumb-badge">${story.isVideo ? '🎥' : '📷'}</div>
        </div>
        <div class="story-card-footer">
          <div style="font-size:11px;color:var(--text-muted)">Story ${i+1} of ${stories.length}</div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-primary btn-sm" style="flex:1;font-size:11px" data-view="${i}">▶ View</button>
            <button class="btn btn-ghost btn-sm" style="font-size:11px" data-dl="${i}">⬇️</button>
          </div>
        </div>
      `;

      card.querySelector('[data-view]').addEventListener('click', (e) => {
        e.stopPropagation();
        openStory(stories, i, username);
      });
      card.querySelector('[data-dl]').addEventListener('click', (e) => {
        e.stopPropagation();
        DownloadManager.download(story.url, `${username}_story_${i+1}`, { type: 'story', username });
      });

      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openStory(stories, i, username); });
      storiesList.appendChild(card);
    });
  }

  // ─── Fullscreen Story Viewer ─────────────────────────────────
  function openStory(storyList, index, username) {
    stories = storyList;
    currentIndex = index;
    currentUsername = username;

    // Try to get profile pic
    svAvatar.src = '';
    svUsername.textContent = `@${username}`;

    fullscreen.classList.add('open');
    document.body.style.overflow = 'hidden';
    renderCurrentStory();
  }

  function renderCurrentStory() {
    clearProgress();
    const story = stories[currentIndex];
    if (!story) return closeStoryViewer();

    svTime.textContent = story.timestamp ? `🕐 ${formatDate(story.timestamp)}` : '';

    // Media
    svImg.classList.add('hidden');
    svVideo.classList.add('hidden');

    if (story.isVideo && story.url) {
      svVideo.src = story.url;
      svVideo.load();
      svVideo.play().catch(() => {});
      svVideo.classList.remove('hidden');
      svDownload.onclick = () => DownloadManager.download(story.url, `${currentUsername}_story_${currentIndex+1}`, { type: 'story', username: currentUsername });
      svVideo.addEventListener('loadedmetadata', () => startProgress(story.duration || svVideo.duration || 5), { once: true });
    } else {
      svImg.src = story.url || story.thumbnailUrl;
      svImg.classList.remove('hidden');
      svDownload.onclick = () => DownloadManager.download(story.url, `${currentUsername}_story_${currentIndex+1}`, { type: 'story', username: currentUsername });
      startProgress(5);
    }

    renderProgressBars();
  }

  function renderProgressBars() {
    progressBar.innerHTML = '';
    stories.forEach((_, i) => {
      const seg = document.createElement('div');
      seg.className = 'story-progress-segment';
      const fill = document.createElement('div');
      fill.className = 'story-progress-fill';
      if (i < currentIndex) fill.classList.add('done');
      seg.appendChild(fill);
      progressBar.appendChild(seg);
    });
  }

  function startProgress(duration) {
    const fills = progressBar.querySelectorAll('.story-progress-fill');
    const fill  = fills[currentIndex];
    if (!fill) return;

    fill.style.transition = 'none';
    fill.style.width = '0%';
    requestAnimationFrame(() => {
      fill.style.transition = `width ${duration}s linear`;
      fill.style.width = '100%';
    });

    progressTimer = setTimeout(() => {
      if (currentIndex < stories.length - 1) {
        currentIndex++;
        renderCurrentStory();
      } else {
        closeStoryViewer();
      }
    }, duration * 1000);
  }

  function clearProgress() {
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
    svVideo.pause();
    svVideo.src = '';
  }

  function closeStoryViewer() {
    clearProgress();
    fullscreen.classList.remove('open');
    document.body.style.overflow = '';
  }

  if (svPrev) svPrev.addEventListener('click', () => {
    if (currentIndex > 0) { currentIndex--; renderCurrentStory(); }
  });
  if (svNext) svNext.addEventListener('click', () => {
    if (currentIndex < stories.length - 1) { currentIndex++; renderCurrentStory(); }
    else closeStoryViewer();
  });
  if (svClose) svClose.addEventListener('click', closeStoryViewer);
  document.addEventListener('keydown', (e) => {
    if (!fullscreen || !fullscreen.classList.contains('open')) return;
    if (e.key === 'ArrowLeft')  { if (currentIndex > 0) { currentIndex--; renderCurrentStory(); } }
    if (e.key === 'ArrowRight') { if (currentIndex < stories.length-1) { currentIndex++; renderCurrentStory(); } else closeStoryViewer(); }
    if (e.key === 'Escape')     closeStoryViewer();
  });

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (wrapDiv)    wrapDiv.classList.toggle('hidden', state !== 'content');
    if (errorDiv)   errorDiv.classList.toggle('hidden', state !== 'error');
    if (initialDiv) initialDiv.classList.toggle('hidden', state !== 'initial');
    if (loadBtn) {
      loadBtn.classList.toggle('loading', state === 'loading');
      loadBtn.disabled = state === 'loading';
    }
    if (state === 'loading' && initialDiv) initialDiv.classList.add('hidden');
  }
  setState('initial');
});
