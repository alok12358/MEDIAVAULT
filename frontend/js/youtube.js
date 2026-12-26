/* ═══════════════════════════════════════════════════════════════
   MediaVault — youtube.js
   High-Performance YouTube Downloader & Live Mobile Player
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  /* ── DOM refs ── */
  let pendingUrl = null;
  let requestId = 0;
  const urlInput    = document.getElementById('yt-url-input');
  const getBtn      = document.getElementById('get-yt-btn') || document.getElementById('yt-search-btn');
  const loadingDiv  = document.getElementById('yt-loading');
  const errorDiv    = document.getElementById('yt-error');
  const errorMsg    = document.getElementById('yt-error-msg');
  const resultDiv   = document.getElementById('yt-result') || document.getElementById('yt-result-section');
  const dlBtn       = document.getElementById('yt-download-btn');

  let currentVideo    = null;
  let selectedQuality = null;
  const kindButtons = Array.from(document.querySelectorAll?.('[data-kind]') || []);
  const formatPanel = document.getElementById('mv-formats');
  const imagePanel = document.getElementById('mv-images');
  let playerOpen      = false;

  /* ── Auto-fill from URL param ── */
  const params = new URLSearchParams(window.location.search);
  const paramUrl = params.get('url');
  if (paramUrl && urlInput) {
    const cleanParam = canonicalizeYouTubeUrl(paramUrl);
    urlInput.value = cleanParam;
    fetchVideo(cleanParam);
  }

  /* ── Trigger on button / enter / paste ── */
  if (getBtn) {
    getBtn.addEventListener('click', () => doFetch());
  }
  if (urlInput) {
    urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') doFetch(); });
    urlInput.addEventListener('paste', () => setTimeout(() => {
      if (isYouTubeUrl(urlInput.value) && normalizeUrl(urlInput.value) !== currentVideo?.webpageUrl) doFetch();
    }, 120));
    urlInput.addEventListener('change', () => {
      if (isYouTubeUrl(urlInput.value) && normalizeUrl(urlInput.value) !== currentVideo?.webpageUrl) doFetch();
    });
  }

  function normalizeUrl(input) {
    const clean = cleanInputString(input);
    if (!clean) return '';
    return canonicalizeYouTubeUrl(clean);
  }

  function doFetch() {
    const raw = urlInput ? urlInput.value : '';
    if (!raw || !raw.trim()) { if (urlInput) urlInput.focus(); return; }
    const url = normalizeUrl(raw);
    if (!isYouTubeUrl(url)) {
      showToast('Please paste a valid YouTube or Shorts link', 'error');
      return;
    }
    urlInput.value = url;
    history.replaceState({}, '', `?url=${encodeURIComponent(url)}`);
    fetchVideo(url);
  }

  /* ════════════════════════════════════════════════════════════
     FETCH VIDEO INFO
  ════════════════════════════════════════════════════════════ */
  async function fetchVideo(url) {
    if (pendingUrl === url) return;
    pendingUrl = url;
    const id = ++requestId;
    setState('loading');
    closePlayer();
    selectedQuality = null;
    currentVideo = null;
    if (dlBtn) {
      dlBtn.style.pointerEvents = 'none';
      dlBtn.style.opacity = '0.6';
      dlBtn.removeAttribute('href');
      dlBtn.setAttribute('aria-disabled', 'true');
      dlBtn.textContent = 'Choose a format';
    }

    try {
      const data = await API.getYouTubeInfo(url);
      if (id !== requestId) return;
      currentVideo = {
        id:             data.id || extractVideoId(url),
        title:          data.title || 'YouTube Video',
        thumbnail:      data.thumbnail || '',
        channel:        data.channel || data.uploader || '',
        channelUrl:     data.channelUrl || '',
        viewCount:      Number(data.viewCount) || 0,
        likeCount:      data.likeCount || null,
        uploadDate:     data.uploadDate || '',
        duration:       data.duration || 0,
        durationFmt:    data.durationFormatted || data.durationStr || '',
        description:    data.description || '',
        webpageUrl:     data.webpageUrl || url,
        isLive:         data.isLive || false,
        qualities:      data.qualities || [],
      };
      renderResult(currentVideo);
      setState('result');
    } catch (err) {
      if (id !== requestId) return;
      if (errorMsg) errorMsg.textContent = err.message || 'Failed to fetch video details. Check URL or try again.';
      setState('error');
    } finally {
      if (id === requestId) pendingUrl = null;
    }
  }

  /* ════════════════════════════════════════════════════════════
     RENDER RESULT
  ════════════════════════════════════════════════════════════ */
  function renderResult(video) {
    const videoId = video.id || extractVideoId(urlInput.value.trim());

    /* ── Thumbnail ── */
    const thumb = document.getElementById('yt-thumb');
    if (thumb) {
      if (video.thumbnail) {
        thumb.src = video.thumbnail;
        thumb.onerror = () => {
          thumb.onerror = null;
          if (videoId) thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
        };
      } else if (videoId) {
        thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      }
    }

    /* ── Duration badge ── */
    const badge = document.getElementById('yt-duration-badge');
    if (badge) badge.textContent = video.durationFmt === 'Full Video' ? '' : video.durationFmt;

    /* ── Live Player setup ── */
    setupPlayer(videoId, video.isLive);

    /* ── Title ── */
    const titleEl = document.getElementById('yt-title');
    if (titleEl) titleEl.textContent = video.title || 'YouTube Video';

    /* ── Meta ── */
    const meta = document.getElementById('yt-meta');
    if (meta) {
      const parts = [];
      if (video.channel)    parts.push(`<span class="yt-meta-item"><b>${esc(video.channel)}</b></span>`);
      if (video.viewCount)  parts.push(`<span class="yt-meta-item">${fmtNum(video.viewCount)} views</span>`);
      if (video.uploadDate) parts.push(`<span class="yt-meta-item">${esc(video.uploadDate)}</span>`);
      if (video.isLive)     parts.push(`<span class="yt-meta-item"><span style="background:#ff0000;color:white;font-size:10px;font-weight:700;padding:2px 7px;border-radius:3px">🔴 LIVE</span></span>`);
      meta.innerHTML = parts.join('');
    }

    /* ── Thumbnail Download strip ── */
    buildThumbStrip(videoId, video.thumbnail);

    /* ── Long Video Tip ── */
    const longVideoTip = document.getElementById('yt-long-video-tip');
    if (longVideoTip) {
      const isLong = (video.duration && video.duration >= 1200) ||
                     (video.durationFmt && video.durationFmt.split(':').length >= 3) ||
                     (video.durationFmt && parseInt(video.durationFmt, 10) >= 20);
      if (isLong) {
        longVideoTip.style.display = 'block';
        longVideoTip.textContent = 'For longer videos, try a smaller resolution to reduce transfer time.';
      } else {
        longVideoTip.style.display = 'none';
      }
    }

    /* ── Quality Grid ── */
    buildQualityGrid(video.qualities || [], video);
    for (const button of kindButtons) {
      const kind = button.dataset.kind;
      button.disabled = kind !== 'image' && !video.qualities.some(q => (q.type === 'audio' ? 'audio' : 'video') === kind);
    }
    if (kindButtons.length) switchKind(kindButtons.find(b => !b.disabled).dataset.kind);

    /* ── History ── */
    loadHistory();
  }

  /* ════════════════════════════════════════════════════════════
     MOBILE-OPTIMIZED PLAYER
  ════════════════════════════════════════════════════════════ */
  function setupPlayer(videoId, isLive) {
    const playOverlay  = document.getElementById('yt-play-overlay');
    const playerView   = document.getElementById('yt-player-view');
    const thumbView    = document.getElementById('yt-thumb-view');
    const closeBtn     = document.getElementById('yt-close-player');
    const iframe       = document.getElementById('yt-iframe');

    if (!videoId) {
      if (playOverlay) playOverlay.style.display = 'none';
      return;
    }

    if (playOverlay) {
      playOverlay.style.display = 'flex';
      playOverlay.onclick = () => {
        if (playerOpen) return;
        // Standard embed URL with playsinline for iOS/Android
        const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0&modestbranding=1`;
        if (iframe) {
          iframe.src = embedUrl;
          iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
          iframe.setAttribute('allowfullscreen', 'true');
        }

        if (thumbView) thumbView.style.display = 'none';
        if (playOverlay) playOverlay.style.display = 'none';
        if (playerView) playerView.style.display = 'block';
        if (closeBtn) closeBtn.style.display = 'flex';
        playerOpen = true;

        // Fallback helper in case embed is blocked
        const fallback  = document.getElementById('yt-embed-fallback');
        const watchLink = document.getElementById('yt-watch-link');
        if (fallback && watchLink) {
          watchLink.href = urlInput.value.trim() || `https://www.youtube.com/watch?v=${videoId}`;
          setTimeout(() => { if (playerOpen) fallback.style.display = 'block'; }, 2500);
        }
      };
    }

    if (closeBtn) closeBtn.onclick = closePlayer;
  }

  function closePlayer() {
    const playerView   = document.getElementById('yt-player-view');
    const thumbView    = document.getElementById('yt-thumb-view');
    const playOverlay  = document.getElementById('yt-play-overlay');
    const closeBtn     = document.getElementById('yt-close-player');
    const iframe       = document.getElementById('yt-iframe');
    const fallback     = document.getElementById('yt-embed-fallback');

    if (iframe) iframe.removeAttribute('src');
    if (playerView) playerView.style.display = 'none';
    if (thumbView) thumbView.style.display = 'block';
    if (playOverlay) playOverlay.style.display = 'flex';
    if (closeBtn) closeBtn.style.display = 'none';
    if (fallback) fallback.style.display = 'none';
    playerOpen = false;
  }

  /* ════════════════════════════════════════════════════════════
     THUMBNAIL DOWNLOAD STRIP
  ════════════════════════════════════════════════════════════ */
  function buildThumbStrip(videoId, mainThumb) {
    const strip = document.getElementById('thumb-dl-strip');
    if (!strip) return;
    strip.innerHTML = '';

    const thumbOptions = [];
    if (videoId) {
      thumbOptions.push({ label: 'Max HD',  quality: 'maxresdefault', url: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg` });
      thumbOptions.push({ label: 'High (HQ)', quality: 'hqdefault',    url: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`     });
      thumbOptions.push({ label: 'Medium',  quality: 'mqdefault',    url: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`     });
    } else if (mainThumb) {
      thumbOptions.push({ label: 'Thumbnail', quality: 'thumbnail', url: mainThumb });
    }

    thumbOptions.forEach(opt => {
      const btn = document.createElement('button');
      btn.className = 'thumb-dl-btn';
      btn.innerHTML = `${opt.label}`;
      btn.title = `Download ${opt.label} thumbnail`;
      btn.addEventListener('click', () => downloadThumbnail(opt.url, opt.quality, videoId));
      strip.appendChild(btn);
    });
  }

  async function downloadThumbnail(imgUrl, quality, videoId) {
    showToast(`Downloading ${quality} thumbnail…`, 'download', 3000);
    try {
      const res = await fetch(`/api/youtube/thumbnail?videoId=${encodeURIComponent(videoId)}&quality=${encodeURIComponent(quality)}`);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 1500) {
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = `thumbnail_${videoId || 'yt'}_${quality}.jpg`;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
          showToast('Thumbnail downloaded! 🖼️', 'success');
          return;
        }
      }
    } catch (_) {}

    // Direct link fallback
    window.open(imgUrl, '_blank');
  }

  /* ════════════════════════════════════════════════════════════
     QUALITY GRID
  ════════════════════════════════════════════════════════════ */
  function switchKind(kind) {
    for (const button of kindButtons) button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    formatPanel.hidden = kind === 'image';
    imagePanel.hidden = kind !== 'image';
    if (kind === 'image') return;
    const grid = document.getElementById('quality-grid');
    const options = Array.from(grid.children);
    const audio = kind === 'audio';
    document.getElementById('format-caption').textContent = audio ? 'Audio format' : 'Video quality';
    document.getElementById('format-hint').textContent = audio
      ? 'MP3 conversion can take a little longer.' : 'Quality depends on the original video. Smaller files usually save faster.';
    for (const option of options) option.hidden = option.getAttribute('data-format') !== kind;
    const visible = options.filter(option => !option.hidden);
    const selected = visible.find(option => option.getAttribute('data-selected') === 'yes');
    (selected || visible.find(option => /720/.test(option.textContent)) || visible[0])?.click();
  }
  kindButtons.forEach(button => button.addEventListener('click', () => switchKind(button.dataset.kind)));

  function buildQualityGrid(qualities, video) {
    const grid = document.getElementById('quality-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!qualities.length) {
      grid.innerHTML = '<p style="color:var(--text-muted);font-size:13px;grid-column:1/-1">No formats available. Video may be protected.</p>';
      return;
    }

    // Prefer a smaller HD file by default. Keep all quality choices accessible.
    const defaultSelectIdx = qualities.findIndex(q => q.type !== 'audio' && /720/.test(q.label));

    qualities.forEach((q, idx) => {
      const isAudio = q.type === 'audio';
      const btn = document.createElement('button');
      btn.className = 'quality-btn';
      btn.setAttribute('data-format', isAudio ? 'audio' : 'video');
      btn.setAttribute('aria-pressed', 'false');
      const name = document.createElement('strong');
      name.textContent = isAudio ? 'MP3' : (q.label || 'Video').replace(/\s*\(Instant\)/gi, '');
      const detail = document.createElement('small');
      detail.textContent = isAudio ? 'Audio only' : q.size ? '~' + q.size : /4K|1440|2160/.test(q.label) ? 'MKV' : 'MP4';
      btn.append(name, detail);
      btn.addEventListener('click', () => selectQuality(btn, q, grid));
      grid.appendChild(btn);
    });

    const targetBtn = grid.querySelectorAll('.quality-btn')[defaultSelectIdx] || grid.querySelector('.quality-btn');
    if (targetBtn && !kindButtons.length) {
      targetBtn.click();
    }
  }

  function selectQuality(btn, q, grid) {
    grid.querySelectorAll('.quality-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    for (const option of grid.children) option.setAttribute('aria-pressed', String(option === btn));
    if (kindButtons.length) {
      for (const option of grid.children) {
        if (!option.hidden) option.setAttribute('data-selected', option === btn ? 'yes' : 'no');
      }
    }
    selectedQuality = q;

    const isAudio = q.type === 'audio' || q.formatId === 'mp3_best';
    const is4K = !isAudio && q.formatId && (String(q.formatId).includes('2160') || String(q.formatId).includes('4k') || String(q.formatId).includes('1440') || String(q.formatId).includes('2k'));
    const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
    const rawTitle = currentVideo?.title || 'YouTube_Video';
    const filename = buildMediaVaultFilename(rawTitle, q.label || q.formatId, isAudio, ext);

    const isRangeEligibleVideo = isFormatRangeEligible(q);

    const targetUrl = currentVideo?.webpageUrl || urlInput?.value.trim() || '';
    const qs = new URLSearchParams({
      url: targetUrl,
      type: isAudio ? 'audio' : 'video',
      title: rawTitle,
      ...(q.formatId ? { formatId: q.formatId } : {}),
      ...(isRangeEligibleVideo ? { rangeFetch: '1' } : {}),
    });
    const downloadUrl = `/api/youtube/download?${qs.toString()}`;

    if (dlBtn) {
      dlBtn.setAttribute('aria-disabled', 'false');
      dlBtn.href = downloadUrl;
      dlBtn.setAttribute('download', filename);
      dlBtn.style.pointerEvents = 'auto';
      dlBtn.style.opacity = '1';
      dlBtn.textContent = isAudio ? 'Download MP3' : 'Download ' + btn.querySelector('strong').textContent;
    }

    const cleanLabel = btn.querySelector('strong').textContent;
    const infoEl = document.getElementById('selected-info');
    const labelEl = document.getElementById('selected-label');
    if (infoEl) infoEl.style.display = 'block';
    if (labelEl) labelEl.textContent = `${cleanLabel} (${filename})`;
  }

  /* ════════════════════════════════════════════════════════════
     RANGE ENGINE CLIENT ELIGIBILITY HELPER
  ════════════════════════════════════════════════════════════ */
  const SUPPORTED_RANGE_CLIENT_ITAGS = new Set(['22', '136', '137', '298', '299', '302', '303']);
  const SUPPORTED_RANGE_CLIENT_LABELS = new Set(['720p', '1080p', '720p_instant', '1080p_instant', '720', '1080']);

  function isFormatRangeEligible(q) {
    if (!q || typeof q !== 'object') return false;
    const isAudio = q.type === 'audio' || q.formatId === 'mp3_best';
    if (isAudio) return false;

    // 1. Direct backend confirmation if available
    if (q.rangeEligible === true) return true;
    if (q.rangeEligible === false) return false;

    // 2. Safe client-side format parsing fallback
    const fmt = String(q.formatId || '').trim().toLowerCase();
    if (!fmt || fmt === 'mp3_best' || fmt === 'audio' || fmt === 'default') return false;
    if (SUPPORTED_RANGE_CLIENT_LABELS.has(fmt)) return true;

    const primarySelector = fmt.split('/')[0].trim();
    const parts = primarySelector.split('+');
    const videoPart = parts[0].trim();

    return SUPPORTED_RANGE_CLIENT_ITAGS.has(videoPart) || SUPPORTED_RANGE_CLIENT_LABELS.has(videoPart);
  }

  /* ════════════════════════════════════════════════════════════
     INSTANT ZERO-BLOCKING DIRECT DOWNLOAD HANDLER
  ════════════════════════════════════════════════════════════ */
  function buildMediaVaultFilename(rawTitle, qualityLabel, isAudio, ext) {
    let clean = (rawTitle || (isAudio ? 'Audio' : 'Video'))
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_');

    clean = clean.replace(/^mediavault_+/i, '');
    if (!clean || clean === '_') clean = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
    if (clean.length > 55) clean = clean.substring(0, 55).replace(/_+$/, '');

    let qTag = '';
    if (isAudio) {
      qTag = '320kbps';
    } else {
      const qStr = String(qualityLabel || '').toLowerCase();
      if (qStr.includes('2160') || qStr.includes('4k')) qTag = '4K';
      else if (qStr.includes('1440') || qStr.includes('2k')) qTag = '2K';
      else if (qStr.includes('1080')) qTag = '1080p';
      else if (qStr.includes('720')) qTag = '720p';
      else if (qStr.includes('480')) qTag = '480p';
      else if (qStr.includes('360')) qTag = '360p';
      else if (qStr.includes('240')) qTag = '240p';
      else if (qStr.includes('144')) qTag = '144p';
      else qTag = 'HD';
    }

    return `MediaVault_${clean}_${qTag}.${ext}`;
  }

  function recordDownload(q) {
    if (!currentVideo || !q) {
      showToast('Please select a quality format first', 'warning');
      return;
    }

    const isAudio = q.type === 'audio' || q.formatId === 'mp3_best';
    const is4K = !isAudio && q.formatId && (String(q.formatId).includes('2160') || String(q.formatId).includes('4k') || String(q.formatId).includes('1440') || String(q.formatId).includes('2k'));
    const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
    const rawTitle = currentVideo.title || 'YouTube_Video';
    const filename = buildMediaVaultFilename(rawTitle, q.label || q.formatId, isAudio, ext);

    const targetUrl = currentVideo.webpageUrl || urlInput.value.trim();
    showToast('Download requested. Check your browser downloads for progress.', 'download');

    // Save to history
    saveToHistory({
      title: currentVideo.title,
      quality: q.label,
      thumbnailUrl: currentVideo.thumbnail,
      mediaUrl: targetUrl,
      filename,
      ext,
      downloadedAt: new Date().toISOString(),
    });
    loadHistory();
  }

  if (dlBtn) {
    dlBtn.addEventListener('click', (e) => {
      if (!currentVideo || !selectedQuality) {
        e.preventDefault();
        showToast('Please select a quality format first', 'warning');
        return;
      }

      // Both desktop and mobile: allow native anchor navigation directly (do NOT preventDefault!).
      // The <a> tag already has href and download attribute set by selectQuality().
      // This reliably invokes the native browser download manager without navigating away from the page
      // or aborting in-flight transfers.
      recordDownload(selectedQuality);
    });
  }

  /* ════════════════════════════════════════════════════════════
     HISTORY & TRACKING SYSTEM
  ════════════════════════════════════════════════════════════ */
  async function saveToHistory(item) {
    try {
      const history = JSON.parse(localStorage.getItem('yt_history') || '[]');
      const filtered = history.filter(h => h.mediaUrl !== item.mediaUrl);
      filtered.unshift(item);
      localStorage.setItem('yt_history', JSON.stringify(filtered.slice(0, 25)));
    } catch (_) {}

    // Track on user dashboard if logged in
    try {
      if (typeof Auth !== 'undefined' && Auth.isLoggedIn && Auth.isLoggedIn()) {
        if (typeof API !== 'undefined' && API.addToHistory) {
          await API.addToHistory({
            type: 'youtube',
            title: item.title,
            mediaUrl: item.mediaUrl,
            thumbnailUrl: item.thumbnailUrl,
            filename: item.filename,
          });
        }
      }
    } catch (err) {
      console.warn('[Tracking System] Sync history error:', err);
    }
  }

  function loadHistory() {
    const section = document.getElementById('yt-history-section');
    const list = document.getElementById('yt-history-list');
    if (!section || !list) return;

    let history = [];
    try { history = JSON.parse(localStorage.getItem('yt_history') || '[]'); } catch (_) {}

    if (!history.length) {
      section.style.display = 'none';
      return;
    }

    section.style.display = 'block';
    list.innerHTML = history.slice(0, 6).map((h, index) => `
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:12px 16px;margin-bottom:10px;border-radius:var(--radius-lg);box-shadow:0 2px 8px rgba(0,0,0,0.04)">
        <img src="${esc(h.thumbnailUrl)}" style="width:68px;height:42px;border-radius:6px;object-fit:cover;background:#000;flex-shrink:0" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-primary)">${esc(h.title || 'YouTube Video')}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">
            <span style="display:inline-block;padding:1px 6px;border-radius:4px;background:var(--primary-light);color:var(--primary);font-weight:700">${esc(h.quality || 'HD')}</span>
            · ${fmtDate(h.downloadedAt)}
          </div>
        </div>
        <button class="btn btn-sm btn-ghost" style="flex-shrink:0" data-history-index="${index}">
          🔄 Re-download
        </button>
      </div>
    `).join('');
  }

  document.getElementById('yt-history-list')?.addEventListener('click', event => {
    const button = event.target.closest('[data-history-index]');
    if (!button || !urlInput) return;
    try {
      const entries = JSON.parse(localStorage.getItem('yt_history') || '[]');
      urlInput.value = entries[button.dataset.historyIndex]?.mediaUrl || '';
      doFetch();
    } catch { showToast('Could not open this history item.', 'warning'); }
  });

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv)   errorDiv.classList.toggle('hidden',   state !== 'error');
    document.querySelector?.('.studio')?.classList.toggle('has-result', state === 'result');
    if (resultDiv)  resultDiv.classList.toggle('hidden',  state !== 'result');
    if (getBtn) {
      getBtn.classList.toggle('loading', state === 'loading');
      getBtn.disabled = state === 'loading';
    }
    if (state !== 'result') closePlayer();
  }

  /* ════════════════════════════════════════════════════════════
     HELPERS & URL PARSING
  ════════════════════════════════════════════════════════════ */
  function cleanInputString(input) {
    if (!input || typeof input !== 'string') return '';
    return input
      .replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '')
      .trim();
  }

  function isYouTubeUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const clean = cleanInputString(url);
    if (extractVideoId(clean)) return true;
    if (/(?:youtube\.com|youtu\.be)\/clip\/[\w-]+/i.test(clean)) return true;
    return false;
  }

  function extractVideoId(url) {
    if (!url || typeof url !== 'string') return null;
    const clean = cleanInputString(url);

    // 1. Try URL object parsing
    try {
      const raw = clean.startsWith('//') ? 'https:' + clean : (clean.startsWith('http') ? clean : 'https://' + clean);
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase();

      if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
        const id = parsed.pathname.replace(/^\/+/, '').split('/')[0].split(/[?#]/)[0];
        if (/^[\w-]{11}$/.test(id)) return id;
      }

      if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
        // Direct query parameter ?v= (any position in query string)
        if (parsed.searchParams.has('v')) {
          const v = parsed.searchParams.get('v');
          if (/^[\w-]{11}$/.test(v)) return v;
        }

        // Mobile web hash e.g. #/watch?v=...
        if (parsed.hash) {
          const hashMatch = parsed.hash.match(/[?&]v=([\w-]{11})/);
          if (hashMatch) return hashMatch[1];
          const hashPath = parsed.hash.match(/(?:shorts|live|embed|v)\/([\w-]{11})/);
          if (hashPath) return hashPath[1];
        }

        // Path segments /shorts/ID, /live/ID, /embed/ID, /v/ID
        const segments = parsed.pathname.split('/').filter(Boolean);
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i].toLowerCase();
          if (['shorts', 'live', 'embed', 'v'].includes(seg) && segments[i + 1]) {
            const id = segments[i + 1].split(/[?#]/)[0];
            if (/^[\w-]{11}$/.test(id)) return id;
          }
        }

        // Attribution redirect URLs
        if (parsed.searchParams.has('u')) {
          const m = parsed.searchParams.get('u').match(/[?&]v=([\w-]{11})/);
          if (m) return m[1];
        }
      }
    } catch (_) {}

    // 2. Regex fallback (handles share text, dirty inputs, missing protocols)
    const shortMatch = clean.match(/youtu\.be\/([\w-]{11})/i);
    if (shortMatch) return shortMatch[1];

    const standardMatch = clean.match(/(?:youtube\.com|youtube-nocookie\.com)\/(?:(?:watch\?[^#\s"']*?[?&]v=|watch\?v=|shorts\/|live\/|embed\/|v\/))([\w-]{11})/i);
    if (standardMatch) return standardMatch[1];

    if (/(?:youtube\.com|youtu\.be)/i.test(clean)) {
      const anyV = clean.match(/[?&]v=([\w-]{11})/i);
      if (anyV) return anyV[1];
      const anyPath = clean.match(/(?:shorts|live|embed|v)\/([\w-]{11})/i);
      if (anyPath) return anyPath[1];
    }

    return null;
  }

  function canonicalizeYouTubeUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const clean = cleanInputString(url);
    const videoId = extractVideoId(clean);
    if (videoId) {
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
    const clipMatch = clean.match(/((?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)?youtube\.com\/clip\/[\w-]+)/i);
    if (clipMatch) {
      let u = clipMatch[1];
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      return u;
    }
    return clean.startsWith('//') ? 'https:' + clean : (clean.startsWith('http') ? clean : (clean ? 'https://' + clean : ''));
  }

  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }

  function fmtNum(n) {
    if (!n || isNaN(n)) return '0';
    if (n >= 1e9) return (n/1e9).toFixed(1)+'B';
    if (n >= 1e6) return (n/1e6).toFixed(1)+'M';
    if (n >= 1e3) return (n/1e3).toFixed(1)+'K';
    return String(n);
  }

  function fmtDate(dateStr) {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      const diff = Date.now() - d.getTime();
      const mins = Math.floor(diff/60000);
      if (mins < 1)  return 'just now';
      if (mins < 60) return `${mins}m ago`;
      const hrs = Math.floor(mins/60);
      if (hrs < 24)  return `${hrs}h ago`;
      return d.toLocaleDateString();
    } catch { return ''; }
  }

  loadHistory();
});
