/* ═══════════════════════════════════════════════════════════════
   MediaVault — youtube.js
   High-Performance YouTube Downloader & Live Mobile Player
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  /* ── DOM refs ── */
  const urlInput    = document.getElementById('yt-url-input');
  const getBtn      = document.getElementById('get-yt-btn') || document.getElementById('yt-search-btn');
  const loadingDiv  = document.getElementById('yt-loading');
  const errorDiv    = document.getElementById('yt-error');
  const errorMsg    = document.getElementById('yt-error-msg');
  const resultDiv   = document.getElementById('yt-result') || document.getElementById('yt-result-section');
  const dlBtn       = document.getElementById('yt-download-btn');

  let currentVideo    = null;
  let pendingUrl = '';
  let requestSequence = 0;
  let selectedQuality = null;
  let playerOpen      = false;
  let isDownloading   = false;

  // Inject dedicated high-speed download styling
  if (!document.getElementById('yt-dl-enhanced-styles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'yt-dl-enhanced-styles';
    styleEl.textContent = `
      @keyframes ytSpin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
      @keyframes ytShimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
      @keyframes ytPulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.4; transform: scale(0.85); } }
      .yt-spin-circle {
        display: inline-block;
        width: 18px;
        height: 18px;
        border: 2.5px solid rgba(255, 255, 255, 0.35);
        border-top-color: #ffffff;
        border-radius: 50%;
        animation: ytSpin 0.75s linear infinite;
        vertical-align: middle;
        margin-right: 8px;
      }
      .yt-dl-status-card {
        margin-top: 14px;
        padding: 14px 16px;
        background: rgba(15, 23, 42, 0.9);
        border: 1px solid rgba(59, 130, 246, 0.35);
        border-radius: 12px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
        backdrop-filter: blur(8px);
        animation: fadeIn 0.25s ease-out;
        text-align: left;
      }
      .yt-status-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 8px;
      }
      .yt-status-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13.5px;
        font-weight: 700;
        color: #38bdf8;
      }
      .yt-status-pct {
        font-size: 12px;
        font-weight: 700;
        color: #94a3b8;
      }
      .yt-pulse-indicator {
        width: 10px;
        height: 10px;
        background: #38bdf8;
        border-radius: 50%;
        box-shadow: 0 0 10px #38bdf8;
        animation: ytPulse 1.2s infinite ease-in-out;
        display: inline-block;
      }
      .yt-status-track {
        width: 100%;
        height: 6px;
        background: rgba(255, 255, 255, 0.1);
        border-radius: 999px;
        overflow: hidden;
        position: relative;
        margin-bottom: 8px;
      }
      .yt-status-bar {
        width: 45%;
        height: 100%;
        background: linear-gradient(90deg, #0284c7, #38bdf8, #818cf8);
        border-radius: 999px;
        animation: ytShimmer 1.4s infinite linear;
      }
      .yt-status-desc {
        font-size: 12px;
        color: #94a3b8;
        line-height: 1.45;
      }
    `;
    document.head.appendChild(styleEl);
  }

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
      if (isYouTubeUrl(urlInput.value)) doFetch();
    }, 120));
    urlInput.addEventListener('change', () => {
      if (isYouTubeUrl(urlInput.value)) doFetch();
    });
  }

  // Also listen directly to the 📋 Paste button for seamless mobile 1-tap fetch
  const pasteBtn = document.querySelector('.btn-paste');
  if (pasteBtn) {
    pasteBtn.addEventListener('click', () => {
      setTimeout(() => {
        if (urlInput && isYouTubeUrl(urlInput.value)) {
          doFetch();
        }
      }, 100);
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
    if (url === pendingUrl) return;
    pendingUrl = url;
    const sequence = ++requestSequence;
    setState('loading');
    closePlayer();
    selectedQuality = null;
    if (dlBtn) {
      dlBtn.style.pointerEvents = 'none';
      dlBtn.style.opacity = '0.6';
      dlBtn.innerHTML = '⬇️ Select Quality to Download';
    }

    try {
      const data = await API.getYouTubeInfo(url);
      if (sequence !== requestSequence) return;
      currentVideo = {
        id:             data.id || extractVideoId(url),
        title:          data.title || 'YouTube Video',
        thumbnail:      data.thumbnail || '',
        channel:        data.channel || '',
        channelUrl:     data.channelUrl || '',
        viewCount:      data.viewCount || 0,
        likeCount:      data.likeCount || null,
        uploadDate:     data.uploadDate || '',
        duration:       data.duration || 0,
        durationFmt:    data.durationFormatted || '',
        description:    data.description || '',
        webpageUrl:     data.webpageUrl || url,
        isLive:         data.isLive || false,
        qualities:      data.qualities || [],
      };
      renderResult(currentVideo);
      setState('result');
    } catch (err) {
      if (sequence !== requestSequence) return;
      if (errorMsg) errorMsg.textContent = err.message || 'Failed to fetch video details. Check URL or try again.';
      setState('error');
    } finally { if (sequence === requestSequence) pendingUrl = ''; }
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
          if (videoId) thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
        };
      } else if (videoId) {
        thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      }
    }

    /* ── Duration badge ── */
    const badge = document.getElementById('yt-duration-badge');
    if (badge) badge.textContent = video.durationFmt || '';

    /* ── Live Player setup ── */
    setupPlayer(videoId, video.isLive);

    /* ── Title ── */
    const titleEl = document.getElementById('yt-title');
    if (titleEl) titleEl.textContent = video.title || 'YouTube Video';

    /* ── Meta ── */
    const meta = document.getElementById('yt-meta');
    if (meta) {
      const parts = [];
      if (video.channel)    parts.push(`<span class="yt-meta-item">📺 <b>${esc(video.channel)}</b></span>`);
      if (video.viewCount)  parts.push(`<span class="yt-meta-item">👁 ${fmtNum(video.viewCount)} views</span>`);
      if (video.uploadDate) parts.push(`<span class="yt-meta-item">📅 ${video.uploadDate}</span>`);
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
        longVideoTip.innerHTML = `
          <div style="display:flex; align-items:center; gap:8px; font-weight:700; color:#10b981; font-size:13px; margin-bottom:4px;">
            <span>🎬 Available formats (${esc(video.durationFmt || 'Full Video')})</span>
          </div>
          <div style="font-size:12px; color:var(--text-secondary); line-height:1.4;">
            Choose one of the verified formats below. Smaller files may download faster; high-resolution video can require audio merging.
          </div>
        `;
      } else {
        longVideoTip.style.display = 'none';
      }
    }

    /* ── Quality Grid ── */
    buildQualityGrid(video.qualities || [], video);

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

    if (iframe) iframe.src = '';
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
      btn.innerHTML = `🖼️ ${opt.label}`;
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
  function buildQualityGrid(qualities, video) {
    const grid = document.getElementById('quality-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!qualities.length) {
      grid.innerHTML = '<p style="color:var(--text-muted);font-size:13px;grid-column:1/-1">No downloadable formats verified. Try again later or open the original video.</p>';
      return;
    }

    const resColor = {
      '4K Ultra HD': '#7c3aed', '4K': '#7c3aed', '2160p': '#7c3aed',
      '1440p 2K': '#0057d9', '2K': '#0057d9', '1440p': '#0057d9',
      '1080p Full HD': '#0057d9', '1080p': '#0057d9',
      '720p HD': '#0284c7', '720p': '#0284c7',
      '480p': '#0891b2',
      '360p Fast': '#059669', '360p': '#059669',
      '240p': '#64748b'
    };

    const isLong = (video?.duration && video.duration >= 1200) ||
                   (video?.durationFmt && video.durationFmt.split(':').length >= 3) ||
                   (video?.durationFmt && parseInt(video.durationFmt, 10) >= 20);

    let defaultSelectIdx = 0;
    if (isLong) {
      const fastIdx = qualities.findIndex(q => q.isInstant && q.type !== 'audio');
      if (fastIdx !== -1) defaultSelectIdx = fastIdx;
    } else {
      const hdIdx = qualities.findIndex(q => q.label?.includes('1080') || q.label?.includes('720'));
      if (hdIdx !== -1) defaultSelectIdx = hdIdx;
    }

    qualities.forEach((q, idx) => {
      const isAudio = q.type === 'audio';
      const isProgressive = q.formatId === '360p' || q.formatId === '360p_instant' || q.formatId === '720p_instant' || q.formatId === '18' || q.formatId === '22';
      const res = q.label;
      const color = isAudio ? '#059669' : (resColor[res] || '#0057d9');

      const btn = document.createElement('button');
      btn.className = `quality-btn${isAudio ? ' audio-btn' : ''} instant-btn`;
      btn.setAttribute('data-idx', idx);
      btn.innerHTML = `
        <span class="quality-res-badge" style="background:${color}">${isAudio ? '🎵 MP3 Audio' : res}</span>
        <span class="instant-tag">${q.isInstant ? "Direct format" : "Processing may be needed"}</span>
        <span class="quality-label">${isAudio ? 'Audio Only' : (isProgressive ? 'Fast Direct Stream' : 'Video + audio')}</span>
        <span class="quality-sub">${esc(q.quality || (isAudio ? 'Best quality MP3' : res))}</span>
        ${q.size ? `<span class="quality-size">~${q.size}</span>` : ''}
      `;

      btn.addEventListener('click', () => {
        selectQuality(btn, q, grid);
      });
      grid.appendChild(btn);
    });

    const targetBtn = grid.querySelectorAll('.quality-btn')[defaultSelectIdx] || grid.querySelector('.quality-btn');
    if (targetBtn) {
      setTimeout(() => targetBtn.click(), 40);
    }
  }

  function selectQuality(btn, q, grid) {
    grid.querySelectorAll('.quality-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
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
      dlBtn.href = downloadUrl;
      dlBtn.setAttribute('download', filename);
      dlBtn.style.pointerEvents = 'auto';
      dlBtn.style.opacity = '1';
      dlBtn.style.background = isAudio ? '#059669' : '#0284c7';
      const cleanLabel = (q.label || '').replace(/\s*\(Instant\)/gi, '').trim();
      dlBtn.innerHTML = isAudio
        ? `🎵 Download MP3 Audio (Instant)`
        : `⚡ Download ${cleanLabel} (Instant)`;
    }

    const cleanLabel = (q.label || '').replace(/\s*\(Instant\)/gi, '').trim();
    const infoEl = document.getElementById('selected-info');
    const labelEl = document.getElementById('selected-label');
    if (infoEl) infoEl.style.display = 'block';
    if (labelEl) labelEl.textContent = `${cleanLabel} — ⚡ Instant Direct Browser Stream (${filename})`;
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

  function triggerInstantDownload(q, options = {}) {
    if (!currentVideo || !q) {
      showToast('Please select a quality format first', 'warning');
      return;
    }

    const isAudio = q.type === 'audio' || q.formatId === 'mp3_best';
    const is4K = !isAudio && q.formatId && (String(q.formatId).includes('2160') || String(q.formatId).includes('4k') || String(q.formatId).includes('1440') || String(q.formatId).includes('2k'));
    const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
    const rawTitle = currentVideo.title || 'YouTube_Video';
    const filename = buildMediaVaultFilename(rawTitle, q.label || q.formatId, isAudio, ext);

    const isRangeEligibleVideo = isFormatRangeEligible(q);

    const targetUrl = currentVideo.webpageUrl || (urlInput ? urlInput.value.trim() : '') || '';
    const qs = new URLSearchParams({
      url: targetUrl,
      type: isAudio ? 'audio' : 'video',
      title: rawTitle,
      ...(q.formatId ? { formatId: q.formatId } : {}),
      ...(isRangeEligibleVideo ? { rangeFetch: '1' } : {}),
    });
    const downloadUrl = `/api/youtube/download?${qs.toString()}`;
    const cleanLabel = (q.label || '').replace(/\s*\(Instant\)/gi, '').trim();

    // 1. Programmatic download fallback if explicitly requested (avoids top-level page navigation)
    if (options && options.programmatic) {
      try {
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = downloadUrl;
        a.setAttribute('download', filename);
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try { document.body.removeChild(a); } catch (_) {}
        }, 1000);
      } catch (_) {
        window.location.assign(downloadUrl);
      }
    }

    // 2. Defer visual button and status card DOM mutations so the browser's native anchor
    // default navigation dispatch completes uninterrupted on desktop Chromium
    setTimeout(() => {
      // High-Impact Button Loading State (locks pointer-events during preparation to prevent abortive spam clicks)
      if (dlBtn) {
        dlBtn.style.pointerEvents = 'none';
        dlBtn.style.opacity = '0.9';
        dlBtn.innerHTML = `<span class="yt-spin-circle"></span><span>⏳ Preparing ${cleanLabel} Download...</span>`;
      }

      // High-Tech Status Card below the button
      let statusBox = document.getElementById('yt-dl-status-card');
      if (!statusBox) {
        statusBox = document.createElement('div');
        statusBox.id = 'yt-dl-status-card';
        statusBox.className = 'yt-dl-status-card';
        if (dlBtn && dlBtn.parentNode) {
          dlBtn.parentNode.insertBefore(statusBox, dlBtn.nextSibling);
        }
      }
      statusBox.style.display = 'block';
      statusBox.style.opacity = '1';
      statusBox.innerHTML = `
        <div class="yt-status-row">
          <div class="yt-status-title">
            <span class="yt-pulse-indicator"></span>
            <span>⏳ Preparing ${cleanLabel} Stream...</span>
          </div>
          <span class="yt-status-pct">Connecting...</span>
        </div>
        <div class="yt-status-track">
          <div class="yt-status-bar"></div>
        </div>
        <div class="yt-status-desc">
          Preparing the selected format. Higher resolutions may take longer to merge and transfer. Check your browser downloads for actual progress.
        </div>
      `;

      showToast(`⏳ Preparing ${cleanLabel} download... High-resolution files may take longer. Check browser download tray when ready ⬇️`, 'download', 7000);

      // Gracefully restore button ready state after 30s processing window (provides ample time for 1080p/MP3 without premature reset)
      setTimeout(() => {
        if (dlBtn) {
          dlBtn.style.pointerEvents = 'auto';
          dlBtn.style.opacity = '1';
          dlBtn.innerHTML = isAudio
            ? `🎵 Download MP3 Audio (Click to Re-download)`
            : `⚡ Download ${cleanLabel} (Click to Re-download)`;
        }
        if (statusBox) {
          statusBox.style.transition = 'opacity 0.6s ease';
          statusBox.style.opacity = '0';
          setTimeout(() => {
            if (statusBox) {
              statusBox.style.display = 'none';
              statusBox.style.opacity = '1';
            }
          }, 600);
        }
      }, 30000);
    }, 50);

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
      triggerInstantDownload(selectedQuality, { programmatic: false });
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
    list.innerHTML = history.slice(0, 6).map(h => `
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:12px 16px;margin-bottom:10px;border-radius:var(--radius-lg);box-shadow:0 2px 8px rgba(0,0,0,0.04)">
        <img src="${h.thumbnailUrl || ''}" style="width:68px;height:42px;border-radius:6px;object-fit:cover;background:#000;flex-shrink:0" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-primary)">${esc(h.title || 'YouTube Video')}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">
            <span style="display:inline-block;padding:1px 6px;border-radius:4px;background:var(--primary-light);color:var(--primary);font-weight:700">${esc(h.quality || 'HD')}</span>
            · ${fmtDate(h.downloadedAt)}
          </div>
        </div>
        <button class="btn btn-sm btn-ghost" style="flex-shrink:0" onclick="const inp=document.getElementById('yt-url-input'); if(inp){inp.value='${esc(h.mediaUrl)}'; (document.getElementById('get-yt-btn') || document.getElementById('yt-search-btn'))?.click();}">
          🔄 Re-download
        </button>
      </div>
    `).join('');
  }

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv)   errorDiv.classList.toggle('hidden',   state !== 'error');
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
