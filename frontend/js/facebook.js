/* ═══════════════════════════════════════════════════════════════
   facebook.js — Facebook video downloader page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput   = document.getElementById('fb-url-input');
  const getBtn     = document.getElementById('get-fb-btn');
  const loadingDiv = document.getElementById('fb-loading');
  const errorDiv   = document.getElementById('fb-error');
  const errorMsg   = document.getElementById('fb-error-msg');
  const resultDiv  = document.getElementById('fb-result');
  const guide      = document.getElementById('fb-guide');

  let currentVideo = null;

  // ─── Auto-fill from URL param ───────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchVideo(params.get('url'));
  }

  getBtn.addEventListener('click', () => {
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
    history.replaceState({}, '', `/facebook.html?url=${encodeURIComponent(url)}`);
    fetchVideo(url);
  });

  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') getBtn.click(); });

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
    if (video.thumbnail) {
      thumb.src = video.thumbnail;
      document.getElementById('fb-thumb-wrap').style.display = 'block';
    } else {
      document.getElementById('fb-thumb-wrap').style.display = 'none';
    }

    document.getElementById('fb-title').textContent = video.title || 'Facebook Video';

    // Build download option buttons
    const optionsEl = document.getElementById('fb-dl-options');
    optionsEl.innerHTML = '';

    if (!video.links || video.links.length === 0) {
      optionsEl.innerHTML = '<p style="color:var(--text-muted);font-size:13px">No download links found. The video may be private.</p>';
      return;
    }

    video.links.forEach(link => {
      const isHD = link.quality === 'HD';
      const opt  = document.createElement('div');
      opt.className = `fb-dl-opt${isHD ? ' hd' : ''}`;
      opt.innerHTML = `
        <div>
          <div class="opt-label">${isHD ? '🔵' : '⚪'} ${escapeHtml(link.label)}</div>
          <div class="opt-sub">${isHD ? 'Best quality available' : 'Standard quality'}</div>
        </div>
        <button class="btn btn-primary btn-sm" style="${isHD ? '' : 'background:var(--bg-card);color:var(--text-primary);border:1px solid var(--border-subtle)'}">
          ⬇️ Download
        </button>
      `;

      const startDownload = () => {
        downloadFBVideo(link.url, `mediavault_fb_${link.quality.toLowerCase()}`, link.quality);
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
    });
  }

  // ─── Instant Download ────────────────────────────────────────────
  function downloadFBVideo(mediaUrl, filename, quality) {
    showToast(`Starting ${quality} download… 🚀`, 'download', 3500);

    const safeBase = (currentVideo?.title || filename || `facebook_${quality.toLowerCase()}`)
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, '_')
      .substring(0, 60);
    const finalFilename = `${safeBase}_${quality.toLowerCase()}`;

    // Direct browser download via server attachment stream (instant, zero memory block)
    const dlUrl = mediaUrl.startsWith('/api/')
      ? mediaUrl
      : `/api/facebook/download?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(finalFilename)}`;

    const a = document.createElement('a');
    a.href = dlUrl;
    a.setAttribute('download', `${finalFilename}.mp4`);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1000);

    // Save to local history
    if (currentVideo) {
      DownloadManager.saveToLocalHistory({
        type:         'facebook',
        platform:     'facebook',
        title:        currentVideo.title,
        thumbnailUrl: currentVideo.thumbnail,
        mediaUrl:     urlInput.value,
        quality,
        filename:     `${finalFilename}.mp4`,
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
