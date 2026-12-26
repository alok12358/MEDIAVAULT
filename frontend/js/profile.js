/* ═══════════════════════════════════════════════════════════════
   profile.js — Profile Viewer + Profile Gather logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {

  // ═══════════════════════════════════════════════════════════════
  // 1. MODE SWITCHER
  // ═══════════════════════════════════════════════════════════════

  const viewerModeEl = document.getElementById('viewer-mode');
  const gatherModeEl = document.getElementById('gather-mode');
  const modeBtns = document.querySelectorAll('.mode-btn');

  let activeMode = 'viewer';

  // Sync from URL param ?mode=gather
  const urlParams = new URLSearchParams(window.location.search);
  const urlMode = urlParams.get('mode');
  if (urlMode === 'gather') switchMode('gather');

  modeBtns.forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
  });

  function switchMode(mode) {
    activeMode = mode;
    modeBtns.forEach(b => {
      const isActive = b.dataset.mode === mode;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-selected', isActive);
    });
    viewerModeEl.classList.toggle('hidden', mode !== 'viewer');
    gatherModeEl.classList.toggle('hidden', mode !== 'gather');

    // Update URL without reloading
    const p = new URLSearchParams(window.location.search);
    p.set('mode', mode);
    history.replaceState({}, '', `${window.location.pathname}?${p.toString()}`);
  }


  // ═══════════════════════════════════════════════════════════════
  // 2. PROFILE VIEWER  (all existing logic, unchanged)
  // ═══════════════════════════════════════════════════════════════

  const usernameInput  = document.getElementById('username-input');
  const gatherInput    = document.getElementById('gather-username-input');
  const loadBtn        = document.getElementById('load-profile-btn');
  const skeleton       = document.getElementById('profile-skeleton');
  const profileContent = document.getElementById('profile-content');
  const profileInitial = document.getElementById('profile-initial');
  const profileError   = document.getElementById('profile-error');
  const errorMsg       = document.getElementById('error-message');
  const mediaModal     = document.getElementById('media-modal');
  const modalTitle     = document.getElementById('modal-title');
  const modalBody      = document.getElementById('modal-body');
  const modalDlBtn     = document.getElementById('modal-download-btn');
  const closeModal     = document.getElementById('close-modal');
  const closeModalBtn  = document.getElementById('modal-close-btn');

  let viewerVersion = 0;
  let currentProfile = null;
  let currentMediaUrl = null;
  let loadedTabs = new Set();

  // Init from URL param
  const requestedUser = urlParams.get('u');
  const urlUsername = requestedUser && instagramProfileUsername(requestedUser);
  if (urlUsername) {
    usernameInput.value = urlUsername;
    gatherInput.value = urlUsername;
    if (activeMode === 'viewer') loadProfile(urlUsername);
  }

  function readUsername(input) {
    const username = instagramProfileUsername(input.value);
    if (!username) {
      showToast('Enter a valid Instagram username or profile link.', 'warning');
      input.focus();
    } else {
      usernameInput.value = username;
      gatherInput.value = username;
    }
    return username;
  }

  loadBtn.addEventListener('click', () => {
    const val = readUsername(usernameInput);
    if (!val) return;
    RecentSearches.add(val);
    const p = new URLSearchParams(window.location.search);
    p.set('u', val);
    history.replaceState({}, '', `${window.location.pathname}?${p.toString()}`);
    loadProfile(val);
  });

  usernameInput.addEventListener('keydown', e => { if (e.key === 'Enter') loadBtn.click(); });

  // Refresh button
  document.getElementById('refresh-viewer-btn')?.addEventListener('click', () => {
    const val = readUsername(usernameInput);
    if (val) { loadedTabs.clear(); loadProfile(val); }
  });

  async function loadProfile(username) {
    const version = ++viewerVersion;
    setViewerLoading(true);
    loadedTabs.clear();
    try {
      const data = await API.getProfile(username);
      if (version !== viewerVersion) return;
      currentProfile = data.profile;
      populateProfile(currentProfile);
      setViewerLoading(false);
      showViewerContent();

      if (currentProfile.isPrivate || currentProfile.isRestricted) {
        showProtectedProfileState(currentProfile);
      } else {
        loadViewerTab('posts', username);
      }
    } catch (err) {
      if (version === viewerVersion) showViewerError(friendlyError(err));
    }
  }

  function populateProfile(p) {
    const picEl = document.getElementById('profile-pic');
    if (picEl) {
      picEl.onerror = function() {
        if (p.profilePicUrl && !this.src.includes('/proxy/image')) {
          this.src = `/api/profile/proxy/image?url=${encodeURIComponent(p.profilePicUrl)}`;
        }
      };
      picEl.src = p.profilePicUrl || '';
      picEl.alt = `@${p.username} profile picture`;
    }

    document.getElementById('profile-username').textContent = `@${p.username}`;
    document.getElementById('profile-fullname').textContent = p.fullName || '';
    document.getElementById('profile-bio').textContent = p.bio || '';
    document.getElementById('profile-website').innerHTML = p.website
      ? `<a href="${p.website}" target="_blank" rel="noopener" style="color:var(--accent-purple);font-size:13px">🔗 ${p.website}</a>`
      : '';
    document.getElementById('profile-category').innerHTML = p.category
      ? `<span class="badge badge-blue">${p.category}</span>`
      : '';

    // Visibility Badge (Public vs Private / Restricted)
    const visBadge = document.getElementById('profile-visibility-badge');
    if (visBadge) {
      if (p.isPrivate) {
        visBadge.className = 'badge';
        visBadge.style.cssText = 'background:rgba(245,158,11,0.15);color:#f59e0b;border:1px solid rgba(245,158,11,0.3);font-weight:600';
        visBadge.textContent = '🔒 Private Account';
      } else if (p.isRestricted) {
        visBadge.className = 'badge';
        visBadge.style.cssText = 'background:rgba(59,130,246,0.15);color:#3b82f6;border:1px solid rgba(59,130,246,0.3);font-weight:600';
        visBadge.textContent = '🌐 Public Profile (13+ Age Check)';
      } else {
        visBadge.className = 'badge badge-green';
        visBadge.style.cssText = '';
        visBadge.textContent = 'Public Profile';
      }
    }

    document.getElementById('stat-posts').textContent     = formatNumber(p.postsCount);
    document.getElementById('stat-followers').textContent = formatNumber(p.followersCount);
    document.getElementById('stat-following').textContent = formatNumber(p.followingCount);

    if (p.isVerified) document.getElementById('verified-badge').classList.remove('hidden');
    if (p.isBusiness) document.getElementById('business-badge').classList.remove('hidden');

    document.getElementById('view-stories-btn').href     = `/instagram-story-downloader?u=${p.username}`;
    document.getElementById('view-highlights-btn').href  = `/instagram-highlights-downloader?u=${p.username}`;

    document.getElementById('download-avatar-btn').onclick = () => {
      if (p.profilePicUrl) {
        window.location.href = `/api/download?url=${encodeURIComponent(p.profilePicUrl)}&filename=${p.username}_dp.jpg`;
      }
    };

    document.title = `@${p.username} (${p.fullName || ''}) — MediaVault`;
  }

  function showProtectedProfileState(p) {
    const isPrivate = !!p.isPrivate;
    const title = isPrivate ? 'Private Profile' : 'Public Profile (13+ Age Check)';
    const desc = isPrivate
      ? 'This account is set to private. You must follow @' + p.username + ' on Instagram to view their media.'
      : 'This account is public, but Instagram places a 13+ age gate on it for non-logged-in visitors. Log into Instagram in Chrome to load posts, stories, and highlights.';

    ['posts', 'reels', 'stories', 'highlights'].forEach(tab => {
      const emptyEl = document.getElementById(`${tab}-empty`);
      const gridEl = document.getElementById(`${tab}-grid`);
      if (gridEl) gridEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        emptyEl.innerHTML = `
          <div style="text-align:center;padding:36px 16px;">
            <div style="font-size:38px;margin-bottom:12px">${isPrivate ? '🔒' : '🌐'}</div>
            <div style="font-size:18px;font-weight:700;color:var(--text-primary);margin-bottom:8px">${title}</div>
            <div style="font-size:13.5px;color:var(--text-muted);max-width:460px;margin:0 auto;line-height:1.6">${desc}</div>
            <div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm profile-open-chrome-btn" style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
                <span>🌐</span> Open Instagram in Chrome to Login
              </button>
              <a href="https://www.instagram.com/${p.username}/" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="display:inline-flex">
                View on Instagram ↗
              </a>
            </div>
            <div class="profile-chrome-status" style="margin-top:10px;font-size:12px;color:var(--brand-primary)"></div>
          </div>
        `;

        const openBtn = emptyEl.querySelector('.profile-open-chrome-btn');
        const statusEl = emptyEl.querySelector('.profile-chrome-status');
        if (openBtn) {
          openBtn.addEventListener('click', async () => {
            openBtn.disabled = true;
            openBtn.textContent = 'Opening Chrome...';
            try {
              const r = await fetch('/api/auth/open-instagram-login', { method: 'POST' });
              const j = await r.json();
              if (j.success) {
                statusEl.textContent = '✅ Instagram login opened in Chrome! Log in there, then click Refresh.';
                openBtn.textContent = 'Opened in Chrome';
              } else {
                statusEl.textContent = 'Please open Chrome and log in to instagram.com.';
                openBtn.disabled = false;
              }
            } catch (_) {
              statusEl.textContent = 'Please log in to instagram.com in Chrome.';
              openBtn.disabled = false;
            }
          });
        }
      }
    });
  }

  // Content tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      const tabName = btn.dataset.tab;
      document.getElementById(`tab-content-${tabName}`).classList.add('active');
      const username = usernameInput.value.trim().replace(/^@/, '');
      if (currentProfile && (currentProfile.isPrivate || currentProfile.isRestricted)) {
        showProtectedProfileState(currentProfile);
      } else if (!loadedTabs.has(tabName) && username) {
        loadViewerTab(tabName, username);
      }
    });
  });

  async function loadViewerTab(tabName, username) {
    if (loadedTabs.has(tabName)) return;
    loadedTabs.add(tabName);
    const version = viewerVersion;
    try {
      if (tabName === 'posts') {
        const data = await API.getPosts(username);
        if (version !== viewerVersion) return;
        if (data.isPrivate || data.isRestricted) {
          showProtectedProfileState(currentProfile || { username, isRestricted: data.isRestricted, isPrivate: true });
          return;
        }
        if (data.requiresLogin || data.requiresChrome) {
          showTabInfoState('posts', data.message || 'Posts require an active browser session.');
          return;
        }
        renderMediaGrid('posts-grid', 'posts-empty', data.posts || [], 'image', data.message);
      } else if (tabName === 'reels') {
        const data = await API.getReels(username);
        if (version !== viewerVersion) return;
        if (data.isPrivate || data.isRestricted) {
          showProtectedProfileState(currentProfile || { username, isRestricted: data.isRestricted, isPrivate: true });
          return;
        }
        if (data.requiresLogin || data.requiresChrome) {
          showTabInfoState('reels', data.message || 'Reels require an active browser session.');
          return;
        }
        renderMediaGrid('reels-grid', 'reels-empty', data.reels || [], 'video', data.message);
      } else if (tabName === 'stories') {
        const data = await API.getStories(username);
        if (version !== viewerVersion) return;
        renderStories(data.stories || [], data.message);
      } else if (tabName === 'highlights') {
        const data = await API.getHighlights(username);
        if (version !== viewerVersion) return;
        if (data.isPrivate || data.isRestricted) {
          showProtectedProfileState(currentProfile || { username, isRestricted: data.isRestricted, isPrivate: true });
          return;
        }
        if (data.requiresLogin) {
          showTabInfoState('highlights', data.message || 'Highlights require an Instagram login session.');
          return;
        }
        renderHighlights(data.highlights || [], data.message);
      }
    } catch (err) {
      if (version !== viewerVersion) return;
      if (tabName === 'stories') {
        loadedTabs.delete(tabName);
        renderStories([], err.message || 'Stories are temporarily unavailable.');
        return;
      }
      const emptyEl = document.getElementById(`${tabName}-empty`);
      if (emptyEl) emptyEl.classList.remove('hidden');
    }
  }

  /** Show an info state in a tab (for login-required / no-data / chrome-required) */
  function showTabInfoState(tabName, message) {
    const emptyEl = document.getElementById(`${tabName}-empty`);
    const gridEl = document.getElementById(`${tabName}-grid`);
    if (gridEl) gridEl.innerHTML = '';
    if (emptyEl) {
      emptyEl.classList.remove('hidden');
      const isLogin = message && (message.toLowerCase().includes('login') || message.toLowerCase().includes('session') || message.toLowerCase().includes('cookie'));
      const isChrome = message && message.toLowerCase().includes('chrome');
      const icon = isLogin ? '🔐' : isChrome ? '🌐' : '📭';
      const title = isLogin ? 'Login Required' : isChrome ? 'Live Browser Required' : 'No Content Available';
      const actionHtml = isLogin
        ? `<div style="margin-top:14px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
             <a href="/instagram-highlights-downloader?u=${currentProfile?.username || ''}" class="btn btn-secondary btn-sm" style="font-size:12px">Open ${tabName.charAt(0).toUpperCase() + tabName.slice(1)} Page ↗</a>
             <a href="https://www.instagram.com/${currentProfile?.username || ''}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm" style="font-size:12px">View on Instagram ↗</a>
           </div>`
        : `<div style="margin-top:14px">
             <a href="https://www.instagram.com/${currentProfile?.username || ''}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="font-size:12px">View on Instagram ↗</a>
           </div>`;
      emptyEl.innerHTML = `
        <div style="text-align:center;padding:32px 16px;">
          <div style="font-size:40px;margin-bottom:12px">${icon}</div>
          <div style="font-size:16px;font-weight:700;color:var(--text-primary);margin-bottom:8px">${title}</div>
          <div style="font-size:13px;color:var(--text-muted);max-width:400px;margin:0 auto;line-height:1.6">${message || 'This content is not available.'}</div>
          ${actionHtml}
        </div>
      `;
    }
  }

  function renderMediaGrid(gridId, emptyId, items, defaultType, message) {
    const grid = document.getElementById(gridId);
    const empty = document.getElementById(emptyId);
    grid.innerHTML = '';
    if (!items.length) {
      empty.classList.remove('hidden');
      if (message && empty) {
        empty.innerHTML = `
          <div style="text-align:center;padding:24px;">
            <div style="font-size:36px;margin-bottom:10px">📭</div>
            <div style="font-size:14px;color:var(--text-muted);line-height:1.6">${message}</div>
          </div>`;
      }
      return;
    }
    empty.classList.add('hidden');
    items.forEach((item, i) => {
      const isVideo = item.isVideo || defaultType === 'video';
      const thumb = item.thumbnailUrl || item.imageUrl || item.videoUrl;
      const div = document.createElement('div');
      div.className = 'media-thumb';
      div.setAttribute('role', 'button');
      div.setAttribute('tabindex', '0');
      div.setAttribute('aria-label', `View ${isVideo ? 'video' : 'image'} ${i + 1}`);
      div.innerHTML = `
        <img src="${thumb || ''}" alt="" loading="lazy" onerror="this.style.background='var(--surface-elevated)'" />
        <div class="media-thumb-overlay">
          <span style="color:white;font-size:12px;font-weight:600">❤️ ${formatNumber(item.likeCount)}</span>
          ${isVideo ? `<span style="color:white;font-size:12px">▶️ ${formatNumber(item.viewCount || 0)}</span>` : ''}
        </div>
        <div class="media-type-badge">${isVideo ? '▶️' : item.type === 'carousel' ? '🖼️' : '📷'}</div>
      `;
      div.addEventListener('click', () => openMediaModal(item));
      div.addEventListener('keydown', e => { if (e.key === 'Enter') openMediaModal(item); });
      grid.appendChild(div);
    });
  }

  function renderStories(stories, message) {
    const grid = document.getElementById('stories-grid');
    const empty = document.getElementById('stories-empty');
    grid.innerHTML = '';
    if (!stories.length) {
      empty.classList.remove('hidden');
      const link = document.createElement('a');
      link.href = '/instagram-story-downloader?u=' + encodeURIComponent(currentProfile?.username || '');
      link.className = 'btn btn-secondary btn-sm';
      link.textContent = 'Open Story viewer';
      const note = document.createElement('p');
      note.textContent = message || 'No active Stories were found.';
      empty.replaceChildren(note,link);
      return;
    }
    empty.classList.add('hidden');
    stories.forEach((story, i) => {
      const div = document.createElement('div');
      div.style.cssText = 'cursor:pointer;text-align:center;flex-shrink:0;width:100px';
      const cover = document.createElement('img');
      cover.alt = story.isVideo ? 'Video' : 'Photo';
      cover.className = 'highlight-cover';
      cover.loading = 'lazy';
      if (story.thumbnailUrl) cover.src = story.thumbnailUrl;
      else cover.hidden = true;
      const ring = document.createElement('div');
      ring.className = 'highlight-ring';
      ring.style.cssText = 'width:80px;height:80px;margin:0 auto 8px';
      ring.appendChild(cover);
      if (!story.thumbnailUrl) ring.textContent = '▶';
      div.append(ring, 'Story ' + (i + 1));
      div.tabIndex = 0;
      div.setAttribute('role','link');
      div.addEventListener('keydown', event => { if (event.key === 'Enter') div.click(); });
      div.addEventListener('click', () => openStoryViewer(stories, i));
      grid.appendChild(div);
    });
  }

  function renderHighlights(highlights, message) {
    const grid = document.getElementById('highlights-grid');
    const empty = document.getElementById('highlights-empty');
    grid.innerHTML = '';
    if (!highlights.length) {
      empty.classList.remove('hidden');
      if (message) {
        empty.innerHTML = `<div style="text-align:center;padding:24px;"><div style="font-size:36px;margin-bottom:8px">⭐</div><div style="font-size:13px;color:var(--text-muted);line-height:1.6">${message}</div><div style="margin-top:12px"><a href="/instagram-highlights-downloader?u=${currentProfile?.username || ''}" class="btn btn-secondary btn-sm" style="font-size:12px">Open Highlights Page ↗</a></div></div>`;
      }
      return;
    }
    empty.classList.add('hidden');
    highlights.forEach(h => {
      const item = document.createElement('div');
      item.className = 'highlight-item';
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', `Highlight: ${h.title}`);
      item.innerHTML = `
        <div class="highlight-ring"><img class="highlight-cover" src="${h.coverUrl || ''}" alt="${h.title}" loading="lazy" onerror="this.src=''" /></div>
        <div class="highlight-label">${h.title || 'Highlight'}</div>
        <div style="font-size:10px;color:var(--text-muted)">${h.itemCount} items</div>
      `;
      item.addEventListener('click', () => {
        const username = usernameInput.value.trim().replace(/^@/, '');
        window.location.href = `/instagram-highlights-downloader?u=${username}&id=${h.id}`;
      });
      item.addEventListener('keydown', e => { if (e.key === 'Enter') item.click(); });
      grid.appendChild(item);
    });
  }

  function openMediaModal(item) {
    const isVideo = item.isVideo || item.videoUrl;
    const mediaUrl = item.videoUrl || item.thumbnailUrl;
    currentMediaUrl = mediaUrl;
    modalTitle.textContent = isVideo ? '🎬 Video' : '📷 Photo';
    modalBody.innerHTML = isVideo
      ? `<video src="${mediaUrl}" controls autoplay muted style="width:100%;border-radius:var(--radius-md);max-height:400px"></video>`
      : `<img src="${item.thumbnailUrl}" alt="Media" style="width:100%;border-radius:var(--radius-md)" onerror="this.alt='Image unavailable'" />`;
    if (item.caption) {
      modalBody.innerHTML += `<p style="font-size:13px;color:var(--text-secondary);margin-top:12px">${item.caption.substring(0, 150)}${item.caption.length > 150 ? '…' : ''}</p>`;
    }
    const statsHtml = [
      item.likeCount    ? `❤️ ${formatNumber(item.likeCount)}`    : '',
      item.commentCount ? `💬 ${formatNumber(item.commentCount)}` : '',
      item.viewCount    ? `👁️ ${formatNumber(item.viewCount)}`    : '',
    ].filter(Boolean).join('  ·  ');
    if (statsHtml) modalBody.innerHTML += `<div style="font-size:12px;color:var(--text-muted);margin-top:8px">${statsHtml}</div>`;
    modalDlBtn.onclick = () => {
      DownloadManager.download(mediaUrl, `${currentProfile?.username}_${isVideo ? 'video' : 'photo'}`, {
        type: isVideo ? 'video' : 'photo',
        username: currentProfile?.username,
        thumbnailUrl: item.thumbnailUrl,
      });
    };
    mediaModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeModalFn() {
    mediaModal.classList.remove('open');
    document.body.style.overflow = '';
    modalBody.innerHTML = '';
  }

  closeModal.addEventListener('click', closeModalFn);
  closeModalBtn.addEventListener('click', closeModalFn);
  mediaModal.addEventListener('click', e => { if (e.target === mediaModal) closeModalFn(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModalFn(); });

  function openStoryViewer(stories, startIndex) {
    const username = currentProfile?.username || usernameInput.value.trim().replace(/^@/, '');
    const params = new URLSearchParams({u:username, focus:stories[startIndex].id});
    window.location.href = '/instagram-story-downloader?' + params;
  }

  // Viewer state helpers
  function setViewerLoading(loading) {
    loadBtn.classList.toggle('loading', loading);
    loadBtn.disabled = loading;
    skeleton.style.display = loading ? 'block' : 'none';
  }

  function showViewerContent() {
    profileInitial.classList.add('hidden');
    profileError.classList.add('hidden');
    profileContent.classList.remove('hidden');
    profileContent.classList.add('animate-fadeInUp');
  }

  function showViewerError(message) {
    setViewerLoading(false);
    profileInitial.classList.add('hidden');
    profileContent.classList.add('hidden');
    profileError.classList.remove('hidden');
    errorMsg.textContent = message;
  }


  // ═══════════════════════════════════════════════════════════════
  // 3. PROFILE GATHER ENGINE
  // ═══════════════════════════════════════════════════════════════

  const gatherBtn         = document.getElementById('gather-btn');
  const gatherSkeleton    = document.getElementById('gather-skeleton');
  const gatherSkStatus    = document.getElementById('gather-skeleton-status');
  const gatherContent     = document.getElementById('gather-content');
  const gatherInitial     = document.getElementById('gather-initial');
  const gatherErrorDiv    = document.getElementById('gather-error');
  const gatherErrorMsg    = document.getElementById('gather-error-msg');
  const gatherRetryBtn    = document.getElementById('gather-retry-btn');

  // Profile summary DOM
  const gatherPic         = document.getElementById('gather-profile-pic');
  const gatherName        = document.getElementById('gather-profile-name');
  const gatherHandle      = document.getElementById('gather-profile-handle');
  const gatherStatPosts   = document.getElementById('gather-stat-posts');
  const gatherStatFollowers = document.getElementById('gather-stat-followers');
  const gatherStatFollowing = document.getElementById('gather-stat-following');
  const gatherViewFullBtn = document.getElementById('gather-view-full-btn');
  const gatherRefreshBtn  = document.getElementById('gather-refresh-btn');

  // People grids
  const followersGrid     = document.getElementById('followers-grid');
  const followingGrid     = document.getElementById('following-grid');
  const followersEmpty    = document.getElementById('followers-empty');
  const followingEmpty    = document.getElementById('following-empty');
  const followersStatus   = document.getElementById('followers-status');
  const followingStatus   = document.getElementById('following-status');

  // Load-more
  const followersMoreWrap = document.getElementById('followers-load-more-wrap');
  const followingMoreWrap = document.getElementById('following-load-more-wrap');
  const followersMoreBtn  = document.getElementById('followers-load-more-btn');
  const followingMoreBtn  = document.getElementById('following-load-more-btn');

  // Filter inputs
  const followersFilter   = document.getElementById('followers-filter-input');
  const followingFilter   = document.getElementById('following-filter-input');

  // Breadcrumb
  const breadcrumb        = document.getElementById('gather-breadcrumb');
  const breadcrumbBackLink= document.getElementById('gather-back-link');
  const breadcrumbName    = document.getElementById('gather-breadcrumb-name');

  // State
  let gatherVersion = 0;
  let gatherUsername      = '';
  let followersCursor     = null;
  let followingCursor     = null;
  let allFollowers        = [];
  let allFollowing        = [];
  let loadingFollowers    = false;
  let loadingFollowing    = false;

  gatherBtn.addEventListener('click', () => {
    const val = readUsername(gatherInput);
    if (!val) return;
    const p = new URLSearchParams(window.location.search);
    p.set('u', val);
    p.set('mode', 'gather');
    history.replaceState({}, '', `${window.location.pathname}?${p.toString()}`);
    gatherProfile(val);
  });

  gatherInput.addEventListener('keydown', e => { if (e.key === 'Enter') gatherBtn.click(); });

  gatherRetryBtn.addEventListener('click', () => {
    if (gatherUsername) gatherProfile(gatherUsername);
  });

  gatherRefreshBtn.addEventListener('click', () => {
    if (gatherUsername) {
      followersCursor = null;
      followingCursor = null;
      allFollowers = [];
      allFollowing = [];
      gatherProfile(gatherUsername);
    }
  });

  // Sub-tabs
  document.querySelectorAll('.gather-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.gather-tab-btn').forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.gather-tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`gtab-content-${btn.dataset.gtab}`).classList.add('active');

      // Lazy-load following tab
      if (btn.dataset.gtab === 'following' && gatherUsername && !allFollowing.length && !loadingFollowing) {
        loadFollowing(gatherUsername, null, true);
      }
    });
  });

  // Filter / search
  followersFilter.addEventListener('input', () => filterPeople('followers'));
  followingFilter.addEventListener('input', () => filterPeople('following'));

  // Load more
  followersMoreBtn.addEventListener('click', () => {
    if (!loadingFollowers && followersCursor) loadFollowers(gatherUsername, followersCursor, false);
  });
  followingMoreBtn.addEventListener('click', () => {
    if (!loadingFollowing && followingCursor) loadFollowing(gatherUsername, followingCursor, false);
  });

  // ── Main gather orchestrator ────────────────────────────────
  async function gatherProfile(username) {
    const version = ++gatherVersion;
    loadingFollowers = loadingFollowing = false;
    followersFilter.value = followingFilter.value = '';
    followersGrid.replaceChildren();
    followingGrid.replaceChildren();
    followersStatus.classList.add('hidden');
    followingStatus.classList.add('hidden');
    for (const button of [followersMoreBtn, followingMoreBtn]) {
      button.disabled = false;
      button.classList.remove('loading');
    }
    followingMoreWrap.style.display = 'none';
    followingEmpty.classList.add('hidden');
    document.querySelector('.gather-tab-btn[data-gtab="followers"]').click();
    gatherUsername = username;
    allFollowers = [];
    allFollowing = [];
    followersCursor = null;
    followingCursor = null;

    setGatherState('loading');
    gatherSkStatus.textContent = 'Gathering profile…';

    try {
      const data = await API.getProfile(username);
      if (version !== gatherVersion) return;
      const p = data.profile;

      if (p.isPrivate || p.isRestricted) {
        setGatherState('error');
        gatherErrorMsg.textContent = 'This profile is private or restricted. Only public profiles are supported.';
        return;
      }

      // Populate profile summary
      gatherPic.src           = p.profilePicUrl || '';
      gatherName.textContent  = p.fullName || p.username;
      gatherHandle.textContent= `@${p.username}`;
      gatherStatPosts.textContent     = formatNumber(p.postsCount);
      gatherStatFollowers.textContent = formatNumber(p.followersCount);
      gatherStatFollowing.textContent = formatNumber(p.followingCount);
      gatherViewFullBtn.onclick = () => {
        switchMode('viewer');
        usernameInput.value = username;
        loadProfile(username);
      };

      document.title = `Gather: @${p.username} — MediaVault`;

      // Show content area before loading people
      setGatherState('content');

      // Load followers immediately
      gatherSkStatus.textContent = 'Gathering recent followers…';
      await loadFollowers(username, null, true);

    } catch (err) {
      if (version !== gatherVersion) return;
      setGatherState('error');
      gatherErrorMsg.textContent = friendlyError(err);
    }
  }

  // ── Load Followers ──────────────────────────────────────────
  async function loadFollowers(username, cursor, firstLoad) {
    const version = gatherVersion;
    if (loadingFollowers) return;
    loadingFollowers = true;

    if (firstLoad) {
      followersGrid.innerHTML = skeletonCards(4);
      followersEmpty.classList.add('hidden');
      followersMoreWrap.style.display = 'none';
    } else {
      followersMoreBtn.classList.add('loading');
      followersMoreBtn.disabled = true;
    }

    try {
      const data = await API.getFollowers(username, cursor);
      if (version !== gatherVersion) return;
      const newFollowers = data.followers || [];
      followersCursor = data.hasMore ? data.nextCursor : null;

      if (firstLoad) allFollowers = newFollowers;
      else           allFollowers = [...allFollowers, ...newFollowers];

      renderPeopleGrid('followers', allFollowers);

      // Status
      followersStatus.textContent = `${allFollowers.length} follower${allFollowers.length === 1 ? '' : 's'} loaded`;
      followersStatus.classList.remove('hidden');

      // Load-more
      if (data.hasMore && followersCursor) {
        followersMoreWrap.style.display = 'block';
      } else {
        followersMoreWrap.style.display = 'none';
      }
    } catch (err) {
      if (version !== gatherVersion) return;
      if (firstLoad) {
        followersGrid.innerHTML = '';
        followersEmpty.classList.remove('hidden');
        followersStatus.classList.add('hidden');
      } else {
        showToast('Could not load more followers. ' + friendlyError(err), 'warning');
      }
    } finally {
      if (version === gatherVersion) {
        loadingFollowers = false;
        followersMoreBtn.classList.remove('loading');
        followersMoreBtn.disabled = false;
      }
    }
  }

  // ── Load Following ──────────────────────────────────────────
  async function loadFollowing(username, cursor, firstLoad) {
    const version = gatherVersion;
    if (loadingFollowing) return;
    loadingFollowing = true;

    if (firstLoad) {
      followingGrid.innerHTML = skeletonCards(4);
      followingEmpty.classList.add('hidden');
      followingMoreWrap.style.display = 'none';
    } else {
      followingMoreBtn.classList.add('loading');
      followingMoreBtn.disabled = true;
    }

    try {
      const data = await API.getFollowing(username, cursor);
      if (version !== gatherVersion) return;
      const newFollowing = data.following || [];
      followingCursor = data.hasMore ? data.nextCursor : null;

      if (firstLoad) allFollowing = newFollowing;
      else           allFollowing = [...allFollowing, ...newFollowing];

      renderPeopleGrid('following', allFollowing);

      followingStatus.textContent = `${allFollowing.length} following loaded`;
      followingStatus.classList.remove('hidden');

      if (data.hasMore && followingCursor) {
        followingMoreWrap.style.display = 'block';
      } else {
        followingMoreWrap.style.display = 'none';
      }
    } catch (err) {
      if (version !== gatherVersion) return;
      if (firstLoad) {
        followingGrid.innerHTML = '';
        followingEmpty.classList.remove('hidden');
        followingStatus.classList.add('hidden');
      } else {
        showToast('Could not load more following. ' + friendlyError(err), 'warning');
      }
    } finally {
      if (version === gatherVersion) {
        loadingFollowing = false;
        followingMoreBtn.classList.remove('loading');
        followingMoreBtn.disabled = false;
      }
    }
  }

  // ── Render a people grid ────────────────────────────────────
  function renderPeopleGrid(type, people) {
    const grid  = type === 'followers' ? followersGrid  : followingGrid;
    const empty = type === 'followers' ? followersEmpty : followingEmpty;
    const filterVal = (type === 'followers' ? followersFilter : followingFilter).value.toLowerCase();

    const filtered = filterVal
      ? people.filter(p =>
          (p.username || '').toLowerCase().includes(filterVal) ||
          (p.fullName  || '').toLowerCase().includes(filterVal)
        )
      : people;

    grid.innerHTML = '';

    if (!filtered.length) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    filtered.forEach((person, i) => {
      const card = document.createElement('div');
      card.className = 'person-card';
      card.style.animationDelay = `${Math.min(i * 0.03, 0.3)}s`;

      const initials = getInitials(person.fullName || person.username || '?');
      const hasAvatar = !!person.profilePicUrl;

      const statusBadge = person.isVerified
        ? '<span class="badge badge-blue badge-sm">✓ Verified</span>'
        : person.isPrivate
          ? '<span class="badge badge-orange badge-sm">🔒 Private</span>'
          : '';

      card.innerHTML = `
        ${hasAvatar
          ? `<img class="person-avatar" src="${person.profilePicUrl}" alt="@${person.username}" loading="lazy"
               onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" /><div class="person-avatar-fallback" style="display:none">${initials}</div>`
          : `<div class="person-avatar-fallback">${initials}</div>`
        }
        <div class="person-info">
          <div class="person-name">${escHtml(person.fullName || person.username || 'Unknown')}</div>
          <div class="person-handle">@${escHtml(person.username || '—')}</div>
          ${statusBadge ? `<div class="person-status">${statusBadge}</div>` : ''}
        </div>
        <div class="person-card-action">
          <button class="btn btn-secondary btn-sm" style="font-size:12px" data-un="${escHtml(person.username || '')}">View Profile</button>
        </div>
      `;

      card.querySelector('[data-un]')?.addEventListener('click', () => {
        openGatheredProfile(person.username);
      });

      grid.appendChild(card);
    });
  }

  // ── Filter handler ──────────────────────────────────────────
  function filterPeople(type) {
    const people = type === 'followers' ? allFollowers : allFollowing;
    if (!people.length) return;
    renderPeopleGrid(type, people);
  }

  // ── Open a gathered profile in Viewer mode ──────────────────
  function openGatheredProfile(username) {
    if (!username) return;

    // Show breadcrumb
    breadcrumb.classList.remove('hidden');
    breadcrumbName.textContent = `@${username}`;
    breadcrumbBackLink.onclick = (e) => {
      e.preventDefault();
      breadcrumb.classList.add('hidden');
      // The gather content is already showing
    };

    // Switch to viewer mode and load the profile
    switchMode('viewer');
    usernameInput.value = username;
    RecentSearches.add(username);

    const p = new URLSearchParams(window.location.search);
    p.set('u', username);
    p.set('mode', 'viewer');
    history.replaceState({}, '', `${window.location.pathname}?${p.toString()}`);

    loadProfile(username);
  }

  // ── Skeleton cards ──────────────────────────────────────────
  function skeletonCards(count) {
    return Array.from({ length: count }, () => `
      <div class="person-card-skeleton">
        <div class="skeleton skeleton-circle" style="width:46px;height:46px;flex-shrink:0"></div>
        <div style="flex:1;display:flex;flex-direction:column;gap:8px">
          <div class="skeleton skeleton-text" style="width:${120 + Math.random() * 60 | 0}px"></div>
          <div class="skeleton skeleton-text-sm" style="width:${80 + Math.random() * 40 | 0}px"></div>
        </div>
      </div>
    `).join('');
  }

  // ── Gather state machine ────────────────────────────────────
  function setGatherState(state) {
    gatherSkeleton.classList.toggle('hidden', state !== 'loading');
    gatherContent.classList.toggle('hidden', state !== 'content');
    gatherInitial.classList.toggle('hidden', state !== 'initial');
    gatherErrorDiv.classList.toggle('hidden', state !== 'error');
    gatherBtn.classList.toggle('loading', state === 'loading');
    gatherBtn.disabled = state === 'loading';
  }

  // A deep link must keep its loading state until the request settles.
  if (urlUsername && activeMode === 'gather') gatherProfile(urlUsername);
  else setGatherState('initial');


  // ═══════════════════════════════════════════════════════════════
  // 4. SHARED UTILITIES
  // ═══════════════════════════════════════════════════════════════

  function friendlyError(err) {
    if (!err) return 'Something went wrong. Please try again.';
    const msg = (err.message || '').toLowerCase();
    const status = err.status || 0;

    if (status === 404 || msg.includes('not found'))
      return "We couldn't find this public profile. Please check the username.";
    if (status === 429 || msg.includes('rate limit') || msg.includes('too many'))
      return 'Instagram temporarily limited this request. Please try again in a moment.';
    if (status === 403 || msg.includes('private'))
      return 'This profile is private. Only publicly available information can be displayed.';
    if (msg.includes('network') || msg.includes('timeout') || msg.includes('timed out'))
      return 'Something went wrong while reaching Instagram. Please check your connection and try again.';
    if (msg.includes('valid') || msg.includes('username'))
      return 'Please enter a valid Instagram username.';

    return err.message || 'Something went wrong while gathering this profile. Please try again.';
  }

  function getInitials(name) {
    return (name || '?')
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase() || '')
      .join('') || '?';
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
});
