/* ═══════════════════════════════════════════════════════════════
   facebook.js — Facebook Video, Reel & Story Downloader
   Supports: 1080p Full HD, Stories (Video & Photo), Watch, MP3
   Instant Download with MediaVault_FB naming & Live Preview
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  let pendingUrl = null;
  let requestId = 0;
  const urlInput      = document.getElementById('fb-url-input');
  const getBtn        = document.getElementById('get-fb-btn') || document.getElementById('fb-search-btn');
  const loadingDiv    = document.getElementById('fb-loading');
  const errorDiv      = document.getElementById('fb-error');
  const errorMsg      = document.getElementById('fb-error-msg');
  const resultDiv     = document.getElementById('fb-result');
  const guide         = document.getElementById('fb-guide');
  const modeTabs      = document.querySelectorAll('.fb-mode-tab');
  const searchHelper  = document.getElementById('fb-search-helper') || document.querySelector('.search-helper');
  const pasteBtn      = document.querySelector('.btn-paste');
  const clearBtn      = document.getElementById('fb-clear-btn');

  let currentVideo = null;
  let activeMode   = 'video'; // 'video' | 'story' | 'watch'

  // Detect mode if page is story downloader
  if (window.location.pathname.includes('story')) {
    activeMode = 'story';
    const storyTab = document.querySelector('.fb-mode-tab[data-mode="story"]');
    if (storyTab) {
      modeTabs.forEach(t => t.classList.remove('active'));
      storyTab.classList.add('active');
    }
  }

  // ─── Mode Tabs Switcher ─────────────────────────────────────────
  if (modeTabs.length > 0) {
    modeTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const mode = tab.dataset.mode;
        if (!mode) return;
        activeMode = mode;
        modeTabs.forEach(t => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        updateInputForMode(mode);
      });
    });
  }

  function updateInputForMode(mode) {
    if (!urlInput) return;
    if (mode === 'story') {
      urlInput.placeholder = 'Paste Facebook Story link (e.g. https://www.facebook.com/stories/...)';
      if (searchHelper) {
        searchHelper.innerHTML = '📖 <strong>Stories Mode:</strong> Supports Facebook Stories (both vertical videos &amp; high-res photos).';
      }
    } else if (mode === 'watch') {
      urlInput.placeholder = 'Paste Facebook Watch link (e.g. https://fb.watch/... or /watch/...)';
      if (searchHelper) {
        searchHelper.innerHTML = '⚡ <strong>Watch Mode:</strong> Supports Facebook Watch clips, livestreams &amp; long videos.';
      }
    } else {
      urlInput.placeholder = 'Paste Facebook video or Reel link (e.g. https://www.facebook.com/reel/...)';
      if (searchHelper) {
        searchHelper.innerHTML = '🎬 <strong>Videos &amp; Reels:</strong> Supports 1080p Full HD, Reels, and public post videos.';
      }
    }
  }

  // ─── Clear Input Button ─────────────────────────────────────────
  if (clearBtn && urlInput) {
    clearBtn.addEventListener('click', () => {
      requestId++;
      pendingUrl = null;
      urlInput.value = '';
      urlInput.focus();
      setState('idle');
    });
  }

  // ─── Auto-fill from URL param ───────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('url') && urlInput) {
    urlInput.value = params.get('url');
    fetchVideo(params.get('url'));
  }

  // ─── Search Button Click ────────────────────────────────────────
  if (getBtn) {
    getBtn.addEventListener('click', () => {
      if (!urlInput) return;
      let url = urlInput.value.trim();
      if (!url) {
        showToast('Please paste a Facebook link first', 'info');
        urlInput.focus();
        return;
      }
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url;
        urlInput.value = url;
      }
      if (!isFBUrl(url)) {
        showToast('Please paste a valid Facebook URL (video, reel, story, or watch)', 'error');
        return;
      }
      history.replaceState({}, '', `${window.location.pathname}?url=${encodeURIComponent(url)}`);
      fetchVideo(url);
    });
  }

  if (urlInput) {
    urlInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && getBtn) getBtn.click();
    });
  }

  // Auto-fetch on paste if valid FB URL
  urlInput?.addEventListener('paste', () => {
    setTimeout(() => {
      let val = urlInput.value.trim();
      if (val && !val.startsWith('http://') && !val.startsWith('https://')) {
        val = 'https://' + val;
        urlInput.value = val;
      }
      if (isFBUrl(val)) {
        if (isFBStoryUrl(val)) {
          const storyTab = document.querySelector('.fb-mode-tab[data-mode="story"]');
          if (storyTab) storyTab.click();
        }
        getBtn?.click();
      }
    }, 150);
  });

  // ─── Clipboard Paste Button ─────────────────────────────────────
  if (pasteBtn && urlInput) {
    pasteBtn.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          urlInput.value = text.trim();
          let cleanVal = urlInput.value;
          if (!cleanVal.startsWith('http://') && !cleanVal.startsWith('https://')) {
            cleanVal = 'https://' + cleanVal;
            urlInput.value = cleanVal;
          }
          if (isFBStoryUrl(cleanVal)) {
            const storyTab = document.querySelector('.fb-mode-tab[data-mode="story"]');
            if (storyTab) storyTab.click();
          }
          getBtn?.click();
        }
      } catch (_) {
        urlInput.focus();
        showToast('Please paste the Facebook link manually', 'info');
      }
    });
  }

  // ─── Fetch Video & Story Info ───────────────────────────────────
  async function fetchVideo(url) {
    if (pendingUrl === url) return;
    pendingUrl = url;
    const id = ++requestId;
    setState('loading');

    try {
      const data = await API.getFacebookInfo(url);
      if (id !== requestId) return;
      if (!data || !data.success || !data.video) {
        throw new Error(data?.error || 'Could not extract Facebook media. Please ensure the post/story is public.');
      }
      currentVideo = data.video;
      populateResult(currentVideo);
      setState('result');
    } catch (err) {
      if (id !== requestId) return;
      console.error('[Facebook] Fetch error:', err);
      const friendlyMsg = err.message || 'Could not extract Facebook media. Please check the link and try again.';
      if (errorMsg) errorMsg.textContent = friendlyMsg;
      setState('error');
      showToast(friendlyMsg, 'error');
    } finally {
      if (id === requestId) pendingUrl = null;
    }
  }

  // ─── Populate Result View ───────────────────────────────────────
  function populateResult(video) {
    const previewWrap = document.getElementById('fb-media-wrap');
    const thumbImg    = document.getElementById('fb-thumb');
    const playTrigger = document.getElementById('fb-play-trigger');
    const videoPlayer = document.getElementById('fb-video-player');
    const isStory     = video.isStory || isFBStoryUrl(video.url || urlInput?.value || '');

    // Reset inline player if any
    if (videoPlayer) {
      videoPlayer.pause();
      videoPlayer.src = '';
      videoPlayer.style.display = 'none';
    }

    if (previewWrap) {
      previewWrap.classList.toggle('story-mode', !!isStory);
      previewWrap.style.display = 'flex';
    }

    if (thumbImg) {
      if (video.thumbnail) {
        thumbImg.src = video.thumbnail;
        thumbImg.style.display = 'block';
      } else {
        thumbImg.style.display = 'none';
      }
    }

    // Find direct progressive video for inline preview
    const directVideoLink = (video.links || []).find(l => l.isDirect && l.type === 'video' && l.url?.startsWith('http'));
    if (playTrigger) {
      if (directVideoLink && videoPlayer) {
        playTrigger.style.display = 'flex';
        playTrigger.onclick = () => {
          thumbImg.style.display = 'none';
          playTrigger.style.display = 'none';
          videoPlayer.src = directVideoLink.url;
          videoPlayer.style.display = 'block';
          videoPlayer.play().catch(() => {});
        };
      } else {
        playTrigger.style.display = 'none';
      }
    }

    // Title
    const titleEl = document.getElementById('fb-title');
    if (titleEl) {
      const cleanTitle = (video.title && video.title !== 'Facebook Video')
        ? video.title
        : (isStory ? 'Facebook Story' : 'Facebook Video / Reel');
      titleEl.textContent = cleanTitle;
    }

    // Meta Pills (Duration, Format, Story tag)
    const metaPillsEl = document.getElementById('fb-meta-pills');
    if (metaPillsEl) {
      metaPillsEl.innerHTML = '';
      
      // Type pill
      const typePill = document.createElement('span');
      typePill.className = 'fb-meta-pill';
      typePill.innerHTML = isStory ? '📖 Story' : '🎬 Video / Reel';
      metaPillsEl.appendChild(typePill);

      // Duration pill if available
      if (video.duration && video.duration > 0) {
        const durPill = document.createElement('span');
        durPill.className = 'fb-meta-pill';
        const mins = Math.floor(video.duration / 60);
        const secs = Math.floor(video.duration % 60);
        durPill.innerHTML = `⏱️ ${mins}:${secs < 10 ? '0' : ''}${secs}`;
        metaPillsEl.appendChild(durPill);
      }

      // Audio synced pill
      const audioPill = document.createElement('span');
      audioPill.className = 'fb-meta-pill';
      audioPill.innerHTML = '🔊 Sound Synced';
      metaPillsEl.appendChild(audioPill);

      // Instant download badge
      const instantPill = document.createElement('span');
      instantPill.className = 'fb-meta-pill';
      instantPill.style.color = '#10b981';
      instantPill.style.borderColor = 'rgba(16,185,129,0.3)';
      instantPill.innerHTML = '⚡ Instant Download';
      metaPillsEl.appendChild(instantPill);
    }

    // Build download option cards
    const optionsEl = document.getElementById('fb-dl-options');
    if (!optionsEl) return;
    optionsEl.innerHTML = '';

    const links = Array.isArray(video.links) ? video.links : [];
    if (links.length === 0) {
      optionsEl.innerHTML = `
        <div style="text-align:center; padding:16px; color:var(--text-muted); font-size:13px;">
          No download streams available. The video or story might be private or restricted.
        </div>
      `;
      return;
    }

    const videoLinks = links.filter(l => l.type === 'video');
    const photoLinks = links.filter(l => l.type === 'image' || l.quality === 'Photo HD');
    const audioLinks = links.filter(l => l.type === 'audio');

    // Helper: render a download card
    const renderCard = (link, isHighlight = false) => {
      const isAudio = link.type === 'audio';
      const isPhoto = link.type === 'image' || link.quality === 'Photo HD';
      const is1080  = link.quality === '1080p' || link.label?.includes('1080p');
      const is720   = link.quality === '720p' || link.quality === 'HD';

      let icon = '🎬';
      if (isPhoto) icon = '📸';
      else if (isAudio) icon = '🎵';
      else if (is1080) icon = '🌟';
      else if (is720) icon = '⚡';

      const card = document.createElement('div');
      card.className = `fb-dl-card${(is1080 || isPhoto) ? ' highlight' : ''}${is720 ? ' instant' : ''}`;

      card.innerHTML = `
        <div class="fb-dl-info">
          <div class="fb-dl-label">
            <span>${icon}</span>
            <span>${escapeHtml(link.label)}</span>
            ${link.isDirect ? '<span class="fb-instant-tag">Direct</span>' : ''}
          </div>
          <div class="fb-dl-note">
            ${escapeHtml(link.note || (isAudio ? 'MP3 Audio Track • Studio Quality' : (isPhoto ? 'High-Res Story Photo • JPG' : 'MP4 Video with Sound')))}
          </div>
        </div>
        <button class="fb-btn-dl" type="button" aria-label="Download ${escapeHtml(link.label)}">
          ⬇️ Download
        </button>
      `;

      const startDl = () => {
        downloadFBMedia(link.url, link.quality, link.type || (isPhoto ? 'image' : (isAudio ? 'audio' : 'video')));
      };

      card.addEventListener('click', (e) => {
        if (e.target.tagName !== 'BUTTON') startDl();
      });

      card.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        startDl();
      });

      optionsEl.appendChild(card);
    };

    // Render Photos (if Story photo available)
    if (photoLinks.length > 0) {
      const pHeader = document.createElement('div');
      pHeader.style.cssText = 'font-size:12px; font-weight:800; margin:10px 0 6px; color:var(--text-secondary); text-transform:uppercase; display:flex; align-items:center; gap:6px; letter-spacing:0.04em;';
      pHeader.innerHTML = '📸 High-Resolution Photo Story';
      optionsEl.appendChild(pHeader);
      photoLinks.forEach(l => renderCard(l, true));
    }

    // Render Videos
    if (videoLinks.length > 0) {
      const vHeader = document.createElement('div');
      vHeader.style.cssText = 'font-size:12px; font-weight:800; margin:10px 0 6px; color:var(--text-secondary); text-transform:uppercase; display:flex; align-items:center; gap:6px; letter-spacing:0.04em;';
      vHeader.innerHTML = isStory ? '🎬 High-Definition Video Story (MP4)' : '🎬 Video Formats with Synchronized Audio (MP4)';
      optionsEl.appendChild(vHeader);
      videoLinks.forEach(l => renderCard(l, l.quality === '1080p'));
    }

    // Render Audio
    if (audioLinks.length > 0) {
      const aHeader = document.createElement('div');
      aHeader.style.cssText = 'font-size:12px; font-weight:800; margin:16px 0 6px; color:var(--text-secondary); text-transform:uppercase; display:flex; align-items:center; gap:6px; letter-spacing:0.04em;';
      aHeader.innerHTML = '🎵 Extracted Audio Track (MP3)';
      optionsEl.appendChild(aHeader);
      audioLinks.forEach(l => renderCard(l, false));
    }
  }

  // ─── Instant Download Handler ───────────────────────────────────
  function downloadFBMedia(mediaUrl, quality, type = 'video') {
    const isAudio = type === 'audio' || String(quality).toUpperCase() === 'MP3';
    const isImage = type === 'image' || String(quality).toUpperCase().includes('PHOTO');
    const ext     = isAudio ? '.mp3' : (isImage ? '.jpg' : '.mp4');

    // Strictly ASCII-safe clean title for filename
    let cleanTitle = (currentVideo?.title || 'Facebook_Media')
      .replace(/[^\w\s-]/gi, '')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .substring(0, 45)
      .trim();
    if (!cleanTitle || cleanTitle === '_') {
      cleanTitle = isAudio ? 'Audio' : (isImage ? 'Story_Photo' : 'Video');
    }

    const cleanQuality = String(quality || 'HD').replace(/[^a-zA-Z0-9]/g, '');
    const cleanFilename = `MediaVault_FB_${cleanTitle}_${cleanQuality}`;

    let dlUrl = mediaUrl;
    if (!dlUrl.startsWith('/api/')) {
      dlUrl = `/api/facebook/download?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(cleanFilename)}&type=${type}`;
    } else {
      if (!dlUrl.includes('filename=')) {
        dlUrl += `&filename=${encodeURIComponent(cleanFilename)}`;
      }
      if (!dlUrl.includes('type=')) {
        dlUrl += `&type=${type}`;
      }
    }

    showToast(`Starting ${quality} download… 🚀`, 'download', 3500);

    // Instant browser trigger (no popup blocker issues, <50ms header response)
    window.location.assign(dlUrl);

    // Save download to local history
    if (currentVideo && window.DownloadManager) {
      DownloadManager.saveToLocalHistory({
        type:         isAudio ? 'audio' : (isImage ? 'image' : 'facebook'),
        platform:     'facebook',
        title:        currentVideo.title || cleanTitle,
        thumbnailUrl: currentVideo.thumbnail,
        mediaUrl:     urlInput?.value || '',
        quality,
        filename:     `${cleanFilename}${ext}`,
        downloadedAt: new Date().toISOString(),
      });
    }
  }

  // ─── State Management ───────────────────────────────────────────
  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv)   errorDiv.classList.toggle('hidden', state !== 'error');
    if (resultDiv)  resultDiv.classList.toggle('hidden', state !== 'result');
    const guideEl = guide || document.getElementById('fb-guide') || document.querySelector('.fb-guide');
    if (guideEl)    guideEl.style.display = state === 'result' ? 'none' : 'block';
    if (getBtn) {
      getBtn.classList.toggle('loading', state === 'loading');
      getBtn.disabled = state === 'loading';
    }
  }

  // ─── URL Validators ─────────────────────────────────────────────
  function isFBUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /facebook\.com|fb\.com|fb\.watch|fb\.me/i.test(url);
  }

  function isFBStoryUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /(?:facebook|fb)\.com\/(?:stories\/|story\.php|share\/p\/|share\/r\/|share\/v\/)/i.test(url);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
});
