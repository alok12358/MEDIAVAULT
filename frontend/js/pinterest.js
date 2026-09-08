/* ═══════════════════════════════════════════════════════════════
   pinterest.js — Pinterest video & image downloader page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput   = document.getElementById('pin-url-input');
  const getBtn     = document.getElementById('get-pin-btn');
  const loadingDiv = document.getElementById('pin-loading');
  const errorDiv   = document.getElementById('pin-error');
  const errorMsg   = document.getElementById('pin-error-msg');
  const resultDiv  = document.getElementById('pin-result');
  const guide      = document.querySelector('.pin-guide');

  let currentPin = null;

  // Auto-fill from URL param
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchPin(params.get('url'));
  }

  getBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!url) return;
    history.replaceState({}, '', `${window.location.pathname}?url=${encodeURIComponent(url)}`);
    fetchPin(url);
  });

  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') getBtn.click(); });

  urlInput.addEventListener('paste', () => {
    setTimeout(() => {
      if (/pinterest\.com|pin\.it/.test(urlInput.value)) getBtn.click();
    }, 150);
  });

  async function fetchPin(url) {
    setState('loading');

    try {
      const data = await API.getSocialInfo(url);
      currentPin = data.video;
      populateResult(currentPin, url);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Could not fetch Pinterest media. Make sure the pin is public.';
      setState('error');
    }
  }

  function populateResult(pin, originalUrl) {
    const thumb = document.getElementById('pin-thumb');
    if (pin.thumbnail) {
      thumb.src = pin.thumbnail;
      thumb.parentElement.style.display = 'flex';
    } else {
      thumb.parentElement.style.display = 'none';
    }

    document.getElementById('pin-title').textContent = pin.title || 'Pinterest Pin';
    document.getElementById('pin-desc').textContent = pin.description || '';

    const optionsEl = document.getElementById('pin-dl-options');
    optionsEl.innerHTML = '';

    // HD Download
    const opt = document.createElement('div');
    opt.className = 'pin-dl-opt';
    opt.innerHTML = `
      <div>
        <div class="opt-label">📌 HD Media (Original Quality)</div>
        <div class="opt-sub">High resolution video / image</div>
      </div>
      <a href="${API.getSocialDownloadUrl(originalUrl, 'best', 'video', pin.title || 'pinterest_pin')}" class="btn btn-primary btn-sm" download>
        ⬇️ Download HD
      </a>
    `;
    optionsEl.appendChild(opt);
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
