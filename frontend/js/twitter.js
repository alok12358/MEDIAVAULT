/* ═══════════════════════════════════════════════════════════════
   twitter.js — Twitter / X video downloader page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput   = document.getElementById('tw-url-input');
  const getBtn     = document.getElementById('get-tw-btn');
  const loadingDiv = document.getElementById('tw-loading');
  const errorDiv   = document.getElementById('tw-error');
  const errorMsg   = document.getElementById('tw-error-msg');
  const resultDiv  = document.getElementById('tw-result');
  const guide      = document.querySelector('.tw-guide');

  let currentVideo = null;

  // Auto-fill from URL param
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchVideo(params.get('url'));
  }

  getBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!url) return;
    history.replaceState({}, '', `${window.location.pathname}?url=${encodeURIComponent(url)}`);
    fetchVideo(url);
  });

  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') getBtn.click(); });

  urlInput.addEventListener('paste', () => {
    setTimeout(() => {
      if (/x\.com|twitter\.com/.test(urlInput.value)) getBtn.click();
    }, 150);
  });

  async function fetchVideo(url) {
    setState('loading');

    try {
      const data = await API.getSocialInfo(url);
      currentVideo = data.video;
      populateResult(currentVideo, url);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Could not fetch video from Twitter / X. Please make sure the tweet is public.';
      setState('error');
    }
  }

  function populateResult(video, originalUrl) {
    const thumb = document.getElementById('tw-thumb');
    if (video.thumbnail) {
      thumb.src = video.thumbnail;
      thumb.parentElement.style.display = 'block';
    } else {
      thumb.parentElement.style.display = 'none';
    }

    document.getElementById('tw-author-name').textContent = video.uploader || '@user';
    document.getElementById('tw-author-handle').textContent = video.uploaderHandle || 'X User';
    document.getElementById('tw-tweet-text').textContent = video.title || video.description || '';

    const optionsEl = document.getElementById('tw-dl-options');
    optionsEl.innerHTML = '';

    // Quality list
    if (video.qualities && video.qualities.length > 0) {
      video.qualities.forEach(q => {
        const opt = document.createElement('div');
        opt.className = 'tw-dl-opt';
        opt.innerHTML = `
          <div>
            <div class="opt-label">🎬 ${q.quality} (MP4)</div>
            <div class="opt-sub">${q.filesize ? formatBytes(q.filesize) : 'Direct Video Stream'}</div>
          </div>
          <a href="${API.getSocialDownloadUrl(originalUrl, q.formatId, 'video', video.title || 'twitter_video')}" class="btn btn-primary btn-sm" download>
            ⬇️ Download
          </a>
        `;
        optionsEl.appendChild(opt);
      });
    } else {
      const opt = document.createElement('div');
      opt.className = 'tw-dl-opt';
      opt.innerHTML = `
        <div>
          <div class="opt-label">🎬 Full HD (MP4)</div>
          <div class="opt-sub">Best available quality</div>
        </div>
        <a href="${API.getSocialDownloadUrl(originalUrl, 'best', 'video', video.title || 'twitter_video')}" class="btn btn-primary btn-sm" download>
          ⬇️ Download HD
        </a>
      `;
      optionsEl.appendChild(opt);
    }
  }

  function setState(state) {
    loadingDiv.classList.toggle('hidden', state !== 'loading');
    errorDiv.classList.toggle('hidden', state !== 'error');
    resultDiv.classList.toggle('hidden', state !== 'result');
    if (guide) guide.style.display = state === 'result' ? 'none' : 'block';
    getBtn.classList.toggle('loading', state === 'loading');
    getBtn.disabled = state === 'loading';
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }
});
