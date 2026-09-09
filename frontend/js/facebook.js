/* ═══════════════════════════════════════════════════════════════
   facebook.js — Facebook video downloader page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput   = document.getElementById('fb-url-input');
  const getBtn     = document.getElementById('get-fb-btn') || document.getElementById('fb-search-btn');
  const loadingDiv = document.getElementById('fb-loading');
  const errorDiv   = document.getElementById('fb-error');
  const errorMsg   = document.getElementById('fb-error-msg');
  const resultDiv  = document.getElementById('fb-result');
  const guide      = document.getElementById('fb-guide');

  let currentVideo = null;

  // ─── Auto-fill from URL param ───────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('url') && urlInput) {
    urlInput.value = params.get('url');
    fetchVideo(params.get('url'));
  }

  if (getBtn) {
    getBtn.addEventListener('click', () => {
      if (!urlInput) return;
      let url = urlInput.value.trim();
      if (!url) return;
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url;
        urlInput.value = url;
      }
      if (!isFBUrl(url)) {
        showToast('Please paste a valid Facebook video URL', 'error');
        return;
      }
      history.replaceState({}, '', `${window.location.pathname}?url=${encodeURIComponent(url)}`);
      fetchVideo(url);
    });
  }

  if (urlInput) {
    urlInput.addEventListener('keydown', e => { if (e.key === 'Enter' && getBtn) getBtn.click(); });
  }

  urlInput.addEventListener('paste', () => {
    setTimeout(() => {
      let val = urlInput.value.trim();
      if (val && !val.startsWith('http://') && !val.startsWith('https://')) {
        val = 'https://' + val;
        urlInput.value = val;
      }
      if (isFBUrl(val)) getBtn.click();
    }, 150);
  });

  const pasteBtn = document.querySelector('.btn-paste');
  if (pasteBtn) {
    pasteBtn.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          urlInput.value = text.trim();
          getBtn.click();
        }
      } catch (_) {
        urlInput.focus();
        showToast('Please paste the Facebook link manually', 'info');
      }
    });
  }

  // ─── Fetch video info ────────────────────────────────────────────
  async function fetchVideo(url) {
    setState('loading');

    try {
      const data = await API.getFacebookInfo(url);
      if (!data || !data.success || !data.video) {
        throw new Error(data?.error || 'Could not extract video. Make sure the video is public.');
      }
      currentVideo = data.video;
      populateResult(currentVideo);
      setState('result');
    } catch (err) {
      console.error('[Facebook] Fetch error:', err);
      if (errorMsg) errorMsg.textContent = err.message || 'Could not extract video. Make sure the video is public.';
      setState('error');
      showToast(err.message || 'Could not extract video', 'error');
    }
  }

  // ─── Populate result ─────────────────────────────────────────────
  function populateResult(video) {
    const thumb = document.getElementById('fb-thumb');
    const thumbWrap = document.getElementById('fb-thumb-wrap');
    if (thumb) {
      if (video.thumbnail) {
        thumb.src = video.thumbnail;
        if (thumbWrap) thumbWrap.style.display = 'block';
      } else {
        if (thumbWrap) thumbWrap.style.display = 'none';
      }
    }

    const titleEl = document.getElementById('fb-title');
    if (titleEl) titleEl.textContent = video.title || 'Facebook Video';

    // Build download option buttons
    const optionsEl = document.getElementById('fb-dl-options');
    if (!optionsEl) return;
    optionsEl.innerHTML = '';

    if (!video.links || video.links.length === 0) {
      optionsEl.innerHTML = '<p style="color:var(--text-muted);font-size:13px">No download links found. The video may be private.</p>';
      return;
    }

    const videoLinks = video.links.filter(l => l.type !== 'audio');
    const audioLinks = video.links.filter(l => l.type === 'audio');

    // Helper to render an option card
    const renderOption = (link) => {
      const isAudio = link.type === 'audio';
      const is1080 = link.quality === '1080p';
      const is720 = link.quality === '720p' || link.quality === 'HD';
      const badgeIcon = isAudio ? '🎵' : (is1080 ? '🌟' : (is720 ? '🔵' : '⚪'));

      const opt = document.createElement('div');
      opt.className = `fb-dl-opt${(is1080 || is720) ? ' hd' : ''}`;
      opt.innerHTML = `
        <div>
          <div class="opt-label">${badgeIcon} ${escapeHtml(link.label)}</div>
          <div class="opt-sub">${escapeHtml(link.note || (isAudio ? 'MP3 Audio' : 'MP4 Video'))}</div>
        </div>
        <button class="btn btn-primary btn-sm" style="${(is1080 || is720) ? '' : 'background:var(--bg-card);color:var(--text-primary);border:1px solid var(--border-subtle)'}">
          ⬇️ Download
        </button>
      `;

      const startDownload = () => {
        downloadFBVideo(link.url, link.quality, link.type || 'video');
      };

      opt.addEventListener('click', (e) => {
        if (e.target.tagName !== 'BUTTON') {
          startDownload();
        }
      });
      opt.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        startDownload();
      });

      optionsEl.appendChild(opt);
    };

    if (videoLinks.length > 0) {
      const vHeader = document.createElement('div');
      vHeader.style.cssText = 'font-size:12px; font-weight:700; margin:4px 0 8px; color:var(--text-secondary); text-transform:uppercase; display:flex; align-items:center; gap:6px;';
      vHeader.innerHTML = '🎬 Video Formats (MP4)';
      optionsEl.appendChild(vHeader);
      videoLinks.forEach(renderOption);
    }

    if (audioLinks.length > 0) {
      const aHeader = document.createElement('div');
      aHeader.style.cssText = 'font-size:12px; font-weight:700; margin:16px 0 8px; color:var(--text-secondary); text-transform:uppercase; display:flex; align-items:center; gap:6px;';
      aHeader.innerHTML = '🎵 Audio Formats (MP3)';
      optionsEl.appendChild(aHeader);
      audioLinks.forEach(renderOption);
    }
  }

  // ─── Instant Download ────────────────────────────────────────────
  function downloadFBVideo(mediaUrl, quality, type = 'video') {
    showToast(`Starting ${quality} download… 🚀`, 'download', 3500);

    const isAudio = type === 'audio' || quality.toUpperCase() === 'MP3';
    const ext = isAudio ? '.mp3' : '.mp4';

    // Strictly ASCII-safe base filename for HTTP headers & URL params
    let asciiBase = (currentVideo?.title || 'facebook_download')
      .replace(/[^\w\s-]/gi, '')
      .replace(/\s+/g, '_')
      .substring(0, 40)
      .trim();
    if (!asciiBase) asciiBase = `mediavault_fb_${Date.now()}`;
    const cleanFilename = `${asciiBase}_${quality.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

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

    const a = document.createElement('a');
    a.href = dlUrl;
    a.setAttribute('download', `${cleanFilename}${ext}`);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1000);

    // Save to local history
    if (currentVideo && window.DownloadManager) {
      DownloadManager.saveToLocalHistory({
        type:         isAudio ? 'audio' : 'facebook',
        platform:     'facebook',
        title:        currentVideo.title,
        thumbnailUrl: currentVideo.thumbnail,
        mediaUrl:     urlInput.value,
        quality,
        filename:     `${cleanFilename}${ext}`,
        downloadedAt: new Date().toISOString(),
      });
    }
  }

  // ─── State management ─────────────────────────────────────────────
  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv) errorDiv.classList.toggle('hidden', state !== 'error');
    if (resultDiv) resultDiv.classList.toggle('hidden', state !== 'result');
    const guideEl = guide || document.getElementById('fb-guide') || document.querySelector('.fb-guide');
    if (guideEl) guideEl.style.display = state === 'result' ? 'none' : 'block';
    if (getBtn) {
      getBtn.classList.toggle('loading', state === 'loading');
      getBtn.disabled = state === 'loading';
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────
  function isFBUrl(url) {
    return /facebook\.com|fb\.com|fb\.watch|fb\.me/.test(url);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
});
