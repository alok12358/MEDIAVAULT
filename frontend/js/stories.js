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

      if (data.requiresLogin) {
        setState('error');
        errorMsg.textContent = data.isPrivate ? 'Stories from private accounts are unavailable.' :
          'Instagram has restricted access to these Stories. Try another public account or open the Story on Instagram.';
        return;
      }

      if (!stories.length) {
        setState('error');
        errorMsg.textContent = data.message || 'No active stories found for this profile. They may be private or have no stories right now.';
        return;
      }

      document.getElementById('stories-profile-username').textContent = '@' + username;
      document.getElementById('stories-avatar').hidden = true;
      renderStoriesGrid(stories, username);
      setState('content');
      if (storiesCount) storiesCount.textContent = `${stories.length} ${stories.length === 1 ? 'story' : 'stories'} found`;

      // Auto-open if idx param
      const idxParam = params.get('idx');
      if (idxParam !== null) {
        openStory(stories, parseInt(idxParam) || 0, username);
      }

    } catch (err) {
      setState('error');
      if (errorMsg) errorMsg.textContent = err.message || 'Failed to load stories.';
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
            <button class="btn btn-ghost btn-sm" style="font-size:11px" aria-label="Download story ${i+1}" data-dl="${i}">⬇️</button>
          </div>
        </div>
      `;

      card.querySelector('[data-view]').addEventListener('click', (e) => {
        e.stopPropagation();
        openStory(stories, i, username);
      });
      card.querySelector('[data-dl]').addEventListener('click', (e) => {
        e.stopPropagation();
        DownloadManager.download(story.url, `${username}_story_${i+1}.${story.isVideo ? 'mp4' : 'jpg'}`, { type: 'story', username });
      });

      card.addEventListener('click', () => openStory(stories, i, username));
      card.addEventListener('keydown', (e) => { if (e.target === card && e.key === 'Enter') openStory(stories, i, username); });
      storiesList.appendChild(card);
    });
  }

  // ─── Fullscreen Story Viewer ─────────────────────────────────
  function openStory(storyList, index, username) {
    stories = storyList;
    currentIndex = index;
    currentUsername = username;

    if (!fullscreen.open) fullscreen.showModal();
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

    renderProgressBars();
    // Media
    svImg.classList.add('hidden');
    svVideo.classList.add('hidden');

    if (story.isVideo && story.url) {
      svVideo.src = story.url;
      svVideo.load();
      svVideo.play().catch(() => {});
      svVideo.classList.remove('hidden');
      svDownload.onclick = () => DownloadManager.download(story.url, `${currentUsername}_story_${currentIndex+1}.${story.isVideo ? 'mp4' : 'jpg'}`, { type: 'story', username: currentUsername });
      svVideo.ontimeupdate = () => {
        const bar = progressBar.querySelectorAll('.story-progress-fill')[currentIndex];
        if (bar && svVideo.duration) bar.style.width = (100 * svVideo.currentTime / svVideo.duration) + '%';
      };
      svVideo.onended = () => svNext.click();
    } else {
      svImg.src = story.url || story.thumbnailUrl;
      svImg.classList.remove('hidden');
      svDownload.onclick = () => DownloadManager.download(story.url, `${currentUsername}_story_${currentIndex+1}.${story.isVideo ? 'mp4' : 'jpg'}`, { type: 'story', username: currentUsername });
      startProgress(5);
    }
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
    svVideo.ontimeupdate = svVideo.onended = null;
    svVideo.removeAttribute('src');
    svVideo.load();
  }

  function closeStoryViewer() {
    clearProgress();
    fullscreen.close();
    fullscreen.classList.remove('open');
    document.body.style.overflow = '';
  }

  fullscreen.addEventListener('cancel', closeStoryViewer);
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
