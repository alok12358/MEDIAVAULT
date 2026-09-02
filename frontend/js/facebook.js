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
    const url = urlInput.value.trim();
    if (!url) return;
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
      if (isFBUrl(urlInput.value)) getBtn.click();
    }, 150);
  });

  // ─── Fetch video info ────────────────────────────────────────────
  async function fetchVideo(url) {
    setState('loading');

    try {
      const data = await API.getFacebookInfo(url);
      currentVideo = data.video;
      populateResult(currentVideo);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Could not extract video. Make sure the video is public.';
      setState('error');
    }
  }

  // ─── Populate result ─────────────────────────────────────────────
  function populateResult(video) {
    const thumb = document.getElementById('fb-thumb');
    if (video.thumbnail) {
      thumb.src = video.thumbnail;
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

      opt.querySelector('button').addEventListener('click', () => {
        downloadFBVideo(link.url, `mediavault_fb_${link.quality.toLowerCase()}`, link.quality);
      });

      optionsEl.appendChild(opt);
    });
  }

  // ─── Download ─────────────────────────────────────────────────────
  async function downloadFBVideo(mediaUrl, filename, quality) {
    showToast(`Downloading ${quality} video…`, 'download', 8000);

    try {
      const { blob, filename: finalName } = await API.downloadFacebook(mediaUrl, filename);
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = finalName || `${filename}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      showToast('Download complete! 🎉', 'success');

      // Save to local history
      if (currentVideo) {
        DownloadManager.saveToLocalHistory({
          type:         'facebook',
          platform:     'facebook',
          title:        currentVideo.title,
          thumbnailUrl: currentVideo.thumbnail,
          mediaUrl:     urlInput.value,
          quality,
          filename:     finalName,
          downloadedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      showToast(err.message || 'Download failed. Try again.', 'error');
    }
  }

  // ─── State management ─────────────────────────────────────────────
  function setState(state) {
    loadingDiv.classList.toggle('hidden', state !== 'loading');
    errorDiv.classList.toggle('hidden', state !== 'error');
    resultDiv.classList.toggle('hidden', state !== 'result');
    guide.style.display = state === 'result' ? 'none' : 'block';
    getBtn.classList.toggle('loading', state === 'loading');
    getBtn.disabled = state === 'loading';
  }

  // ─── Helpers ─────────────────────────────────────────────────────
  function isFBUrl(url) {
    return /facebook\.com|fb\.com|fb\.watch/.test(url);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
});
