/* ═══════════════════════════════════════════════════════════════
   tiktok.js — TikTok video downloader page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput   = document.getElementById('tt-url-input');
  const getBtn     = document.getElementById('get-tt-btn');
  const loadingDiv = document.getElementById('tt-loading');
  const errorDiv   = document.getElementById('tt-error');
  const errorMsg   = document.getElementById('tt-error-msg');
  const resultDiv  = document.getElementById('tt-result');
  const guide      = document.querySelector('.tt-guide');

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
      if (/tiktok\.com/.test(urlInput.value)) getBtn.click();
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
      errorMsg.textContent = err.message || 'Could not fetch TikTok video. Please make sure the video is public.';
      setState('error');
    }
  }

  function populateResult(video, originalUrl) {
    const thumb = document.getElementById('tt-thumb');
    if (video.thumbnail) {
      thumb.src = video.thumbnail;
      thumb.parentElement.style.display = 'block';
    } else {
      thumb.parentElement.style.display = 'none';
    }

    document.getElementById('tt-author-name').textContent = video.uploader || '@creator';
    document.getElementById('tt-author-handle').textContent = video.uploaderHandle || 'TikTok Creator';
    document.getElementById('tt-caption').textContent = video.title || video.description || '';

    document.getElementById('tt-likes').textContent = formatNumber(video.likeCount);
    document.getElementById('tt-comments').textContent = formatNumber(video.commentCount);
    document.getElementById('tt-shares').textContent = formatNumber(video.shareCount);

    const optionsEl = document.getElementById('tt-dl-options');
    optionsEl.innerHTML = '';

    // Main HD Watermark-free button
    const mainBtn = document.createElement('div');
    mainBtn.className = 'tt-dl-opt nowm';
    mainBtn.innerHTML = `
      <div>
        <div class="opt-label">✨ Full HD (No Watermark)</div>
        <div class="opt-sub">Highest bitrate clean MP4 stream</div>
      </div>
      <a href="${API.getSocialDownloadUrl(originalUrl, 'best', 'video', video.title || 'tiktok_video')}" class="btn btn-primary btn-sm" download>
        ⬇️ Download HD
      </a>
    `;
    optionsEl.appendChild(mainBtn);

    // Audio MP3 button
    const audioBtn = document.createElement('div');
    audioBtn.className = 'tt-dl-opt';
    audioBtn.innerHTML = `
      <div>
        <div class="opt-label">🎵 Audio Only (MP3)</div>
        <div class="opt-sub">Original sound extract</div>
      </div>
      <a href="${API.getSocialDownloadUrl(originalUrl, 'best', 'audio', video.title || 'tiktok_audio')}" class="btn btn-ghost btn-sm" download style="border:1px solid var(--border-subtle)">
        🎵 Download MP3
      </a>
    `;
    optionsEl.appendChild(audioBtn);
  }

  function setState(state) {
    loadingDiv.classList.toggle('hidden', state !== 'loading');
    errorDiv.classList.toggle('hidden', state !== 'error');
    resultDiv.classList.toggle('hidden', state !== 'result');
    if (guide) guide.style.display = state === 'result' ? 'none' : 'block';
    getBtn.classList.toggle('loading', state === 'loading');
    getBtn.disabled = state === 'loading';
  }
});
