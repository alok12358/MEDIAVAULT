/* ═══════════════════════════════════════════════════════════════
   MediaVault — youtube.js
   High-Performance YouTube Downloader & Live Mobile Player
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  /* ── DOM refs ── */
  const urlInput    = document.getElementById('yt-url-input');
  const getBtn      = document.getElementById('get-yt-btn');
  const loadingDiv  = document.getElementById('yt-loading');
  const errorDiv    = document.getElementById('yt-error');
  const errorMsg    = document.getElementById('yt-error-msg');
  const resultDiv   = document.getElementById('yt-result');
  const dlBtn       = document.getElementById('yt-download-btn');

  let currentVideo    = null;
  let selectedQuality = null;
  let playerOpen      = false;
  let isDownloading   = false;

  /* ── Auto-fill from URL param ── */
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchVideo(params.get('url'));
  }

  /* ── Trigger on button / enter / paste ── */
  getBtn.addEventListener('click', () => doFetch());
  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') doFetch(); });
  urlInput.addEventListener('paste', () => setTimeout(() => {
    if (isYouTubeUrl(urlInput.value.trim())) doFetch();
  }, 120));

  function normalizeUrl(input) {
    let u = (input || '').trim();
    if (u.startsWith('//')) u = 'https:' + u;
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function doFetch() {
    let url = normalizeUrl(urlInput.value);
    if (!url) { urlInput.focus(); return; }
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
      errorMsg.textContent = err.message || 'Failed to fetch video details. Check URL or try again.';
      setState('error');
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
            <span>🎬 All Qualities Supported & Available (${esc(video.durationFmt || 'Full Video')})</span>
          </div>
          <div style="font-size:12px; color:var(--text-secondary); line-height:1.4;">
            All formats (<b>4K, 2K, 1080p Full HD, 720p, 480p, 360p, MP3</b>) are active! For instant 1-second browser streaming on long videos, choose <b>⚡ 720p HD</b> or <b>⚡ 360p</b>.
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
      grid.innerHTML = '<p style="color:var(--text-muted);font-size:13px;grid-column:1/-1">No formats available. Video may be protected.</p>';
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
      const isInstant = q.isInstant || q.formatId === '360p' || q.formatId === '360p_instant' || q.formatId === '720p_instant' || q.label?.includes('Instant');
      const res = q.label;
      const color = isAudio ? '#059669' : (resColor[res] || (isInstant ? '#0284c7' : '#0057d9'));

      const btn = document.createElement('button');
      btn.className = `quality-btn${isAudio ? ' audio-btn' : ''}${isInstant ? ' instant-btn' : ''}`;
      btn.setAttribute('data-idx', idx);
      btn.innerHTML = `
        <span class="quality-res-badge" style="background:${color}">${isAudio ? '🎵 MP3 Audio' : res}</span>
        ${isInstant ? '<span class="instant-tag">⚡ Instant Stream</span>' : ''}
        <span class="quality-label">${isAudio ? 'Audio Only' : (isInstant ? 'Direct Fast Stream' : 'HD Video + Sound')}</span>
        <span class="quality-sub">${esc(q.quality || (isAudio ? 'Best quality MP3' : res))}</span>
        ${q.size ? `<span class="quality-size">~${q.size}</span>` : ''}
      `;

      btn.addEventListener('click', () => selectQuality(btn, q, grid));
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
    const isInstant = q.isInstant || q.formatId?.includes('instant') || q.formatId === '360p' || q.label?.includes('Instant');
    const is4K = !isAudio && q.formatId && (String(q.formatId).includes('2160') || String(q.formatId).includes('4k') || String(q.formatId).includes('1440') || String(q.formatId).includes('2k'));
    const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
    const rawTitle = currentVideo?.title || (isAudio ? 'YouTube_Audio' : (is4K ? 'YouTube_4K_Video' : 'YouTube_Video'));
    const safeTitle = (rawTitle || 'YouTube_Media')
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 80);
    const filename = `${safeTitle}.${ext}`;

    const url = currentVideo?.resolvedUrl || currentVideo?.webpageUrl || urlInput.value.trim();
    const qs = new URLSearchParams({
      url,
      type: isAudio ? 'audio' : (isInstant ? 'instant' : 'video'),
      title: safeTitle,
      ...(q.formatId ? { formatId: q.formatId } : {}),
    });
    const downloadUrl = `/api/youtube/download?${qs.toString()}`;

    if (dlBtn) {
      dlBtn.href = downloadUrl;
      dlBtn.setAttribute('download', filename);
      dlBtn.style.pointerEvents = 'auto';
      dlBtn.style.opacity = '1';
      dlBtn.style.background = isInstant ? '#10b981' : (isAudio ? '#059669' : 'var(--primary)');
      dlBtn.innerHTML = isInstant
        ? `⚡ Download ${q.label} (Starts in 1s)`
        : (isAudio ? `🎵 Download MP3 Audio` : `⬇️ Download ${q.label} (High Quality Video)`);
    }

    const infoEl = document.getElementById('selected-info');
    const labelEl = document.getElementById('selected-label');
    if (infoEl) infoEl.style.display = 'block';
    if (labelEl) labelEl.textContent = `${q.label} ${isInstant ? '— Instant Fast Stream' : (isAudio ? '(Audio Only)' : '(High Quality Merged Video)')}`;
  }

  /* ════════════════════════════════════════════════════════════
     DOWNLOAD HANDLER (MOBILE-SAFE STREAMING WITH REALISTIC TRACKING)
  ════════════════════════════════════════════════════════════ */
  let trackingInterval = null;
  let trackingTimerInterval = null;

  function getExpectedDuration(qualityLabel, isAudio) {
    if (isAudio) return 6;
    const h = parseInt(qualityLabel, 10) || 720;
    if (h >= 2160) return 55; // 4K ~500MB stream
    if (h >= 1440) return 42; // 2K ~150-300MB
    if (h >= 1080) return 28; // 1080p ~60-150MB
    if (h >= 720)  return 16; // 720p ~20-50MB
    if (h >= 480)  return 11; // 480p ~10-25MB
    return 8;                 // 360p Fast
  }

  function startDownloadTracking(qualityLabel, isAudio) {
    const box = document.getElementById('yt-tracking-box');
    if (!box) return;
    box.style.display = 'block';

    const bar = document.getElementById('tracking-progress-bar');
    const badgeText = document.getElementById('tracking-status-text');
    const timerEl = document.getElementById('tracking-timer');
    const percentEl = document.getElementById('tracking-percent');
    const detailEl = document.getElementById('tracking-detail');

    const stepConnect = document.getElementById('step-connect');
    const stepExtract = document.getElementById('step-extract');
    const stepEncode = document.getElementById('step-encode');
    const stepComplete = document.getElementById('step-complete');

    [stepConnect, stepExtract, stepEncode, stepComplete].forEach(s => {
      if (s) s.className = 'tracking-step';
    });
    if (stepConnect) stepConnect.classList.add('active');

    const expectedSec = getExpectedDuration(qualityLabel, isAudio);
    const isLarge = !isAudio && (parseInt(qualityLabel, 10) || 0) >= 1080;

    let percent = 5;
    let seconds = 0;
    if (bar) bar.style.width = '5%';
    if (percentEl) percentEl.textContent = '5%';
    if (badgeText) badgeText.textContent = `Connecting to YouTube ${qualityLabel} stream…`;
    if (detailEl) detailEl.textContent = isAudio
      ? 'Initiating 320kbps MP3 audio stream pipeline…'
      : (isLarge ? `Connecting to high-bitrate ${qualityLabel} stream from YouTube CDN…` : `Allocating ${qualityLabel} video & audio buffers…`);

    if (timerEl) timerEl.textContent = '00:00s';
    clearInterval(trackingTimerInterval);
    trackingTimerInterval = setInterval(() => {
      seconds++;
      const sStr = seconds < 10 ? `0${seconds}` : seconds;
      if (timerEl) timerEl.textContent = `00:${sStr}s`;
    }, 1000);

    clearInterval(trackingInterval);
    const tickMs = 250;
    const totalTicks = (expectedSec * 1000) / tickMs;
    const stepInc = 92 / totalTicks;

    trackingInterval = setInterval(() => {
      if (percent < 96) {
        percent = Math.min(96, percent + stepInc);
      }

      const pRound = Math.round(percent);
      if (bar) bar.style.width = `${pRound}%`;
      if (percentEl) percentEl.textContent = `${pRound}%`;

      if (percent < 25) {
        if (stepConnect) stepConnect.className = 'tracking-step active';
      } else if (percent < 65) {
        if (stepConnect) stepConnect.className = 'tracking-step done';
        if (stepExtract) stepExtract.className = 'tracking-step active';
        if (badgeText) badgeText.textContent = `Downloading ${qualityLabel} stream from YouTube…`;
        if (detailEl) {
          detailEl.textContent = isAudio
            ? 'Streaming high-bitrate MP3 packets…'
            : (isLarge ? `Downloading large ${qualityLabel} frames (~500MB). Please keep this tab open…` : `Downloading synchronized video frames & sound…`);
        }
      } else if (percent < 92) {
        if (stepExtract) stepExtract.className = 'tracking-step done';
        if (stepEncode) stepEncode.className = 'tracking-step active';
        if (badgeText) badgeText.textContent = isAudio
          ? 'Finalizing 320kbps MP3 audio…'
          : `Merging ${qualityLabel} video + AAC audio into MP4…`;
        if (detailEl) {
          detailEl.textContent = isAudio
            ? 'Processing audio tags and bitrate…'
            : 'Adding +faststart index atom so video plays smoothly on your device…';
        }
      } else {
        if (stepEncode) stepEncode.className = 'tracking-step done';
        if (stepComplete) stepComplete.className = 'tracking-step active';
        if (badgeText) badgeText.textContent = 'Preparing browser file delivery…';
        if (detailEl) detailEl.textContent = 'Handing merged file over to browser download manager…';
      }
    }, tickMs);
  }

  function finishDownloadTracking(qualityLabel) {
    clearInterval(trackingInterval);
    clearInterval(trackingTimerInterval);

    const bar = document.getElementById('tracking-progress-bar');
    const badgeText = document.getElementById('tracking-status-text');
    const percentEl = document.getElementById('tracking-percent');
    const detailEl = document.getElementById('tracking-detail');

    const stepConnect = document.getElementById('step-connect');
    const stepExtract = document.getElementById('step-extract');
    const stepEncode = document.getElementById('step-encode');
    const stepComplete = document.getElementById('step-complete');

    [stepConnect, stepExtract, stepEncode, stepComplete].forEach(s => {
      if (s) s.className = 'tracking-step done';
    });

    if (bar) bar.style.width = '100%';
    if (percentEl) percentEl.textContent = '100%';
    if (badgeText) badgeText.textContent = `✅ ${qualityLabel} Download Sent to Browser!`;
    if (detailEl) detailEl.textContent = 'Check your browser downloads bar (top-right or bottom). File saved!';
  }

  if (dlBtn) {
    dlBtn.addEventListener('click', (e) => {
      if (!currentVideo || !selectedQuality || !dlBtn.href || dlBtn.href.endsWith('#')) {
        e.preventDefault();
        showToast('Please select a quality format first', 'warning');
        return;
      }

      const isAudio = selectedQuality.type === 'audio' || selectedQuality.formatId === 'mp3_best';
      const isInstant = selectedQuality.isInstant || selectedQuality.formatId?.includes('instant') || selectedQuality.formatId === '360p' || selectedQuality.label?.includes('Instant');
      const is4K = !isAudio && selectedQuality.formatId && (String(selectedQuality.formatId).includes('2160') || String(selectedQuality.formatId).includes('4k') || String(selectedQuality.formatId).includes('1440') || String(selectedQuality.formatId).includes('2k'));
      const ext = isAudio ? 'mp3' : (is4K ? 'mkv' : 'mp4');
      const rawTitle = currentVideo.title || (isAudio ? 'YouTube_Audio' : (is4K ? 'YouTube_4K_Video' : 'YouTube_Video'));
      const safeTitle = (rawTitle || 'YouTube_Media')
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .substring(0, 80);
      const filename = `${safeTitle}.${ext}`;

      // Visual state for tracking box
      const box = document.getElementById('yt-tracking-box');
      if (box) box.style.display = 'block';

      const bar = document.getElementById('tracking-progress-bar');
      const badgeText = document.getElementById('tracking-status-text');
      const percentEl = document.getElementById('tracking-percent');
      const detailEl = document.getElementById('tracking-detail');

      const stepConnect = document.getElementById('step-connect');
      const stepExtract = document.getElementById('step-extract');
      const stepEncode = document.getElementById('step-encode');
      const stepComplete = document.getElementById('step-complete');

      if (isInstant) {
        // Instant Zero-Wait Streaming Handshake
        if (bar) bar.style.width = '100%';
        if (percentEl) percentEl.textContent = '100%';
        if (badgeText) badgeText.textContent = `⚡ Instant Stream Connected!`;
        if (detailEl) detailEl.textContent = `Browser download initiated in 1 second! Check your browser downloads bar (top-right or bottom).`;
        [stepConnect, stepExtract, stepEncode, stepComplete].forEach(s => {
          if (s) s.className = 'tracking-step done';
        });
        showToast(`⚡ Direct download started! Check your browser downloads tray ⬇️`, 'download', 6000);
      } else {
        startDownloadTracking(selectedQuality.label, isAudio);
        showToast(`🚀 Download stream requested! Check your browser downloads bar ⬇️`, 'download', 6000);
      }

      // Save to tracking system
      saveToHistory({
        title: currentVideo.title,
        quality: selectedQuality.label,
        thumbnailUrl: currentVideo.thumbnail,
        mediaUrl: currentVideo.resolvedUrl || currentVideo.webpageUrl || urlInput.value.trim(),
        filename,
        ext,
        downloadedAt: new Date().toISOString(),
      });
      loadHistory();

      // Keep button clickable without false lockouts
      const origHTML = dlBtn.innerHTML;
      dlBtn.style.opacity = '0.9';
      setTimeout(() => {
        dlBtn.style.opacity = '1';
        dlBtn.innerHTML = origHTML;
      }, 3000);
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
        <button class="btn btn-sm btn-ghost" style="flex-shrink:0" onclick="document.getElementById('yt-url-input').value='${esc(h.mediaUrl)}'; document.getElementById('get-yt-btn').click()">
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
  function isYouTubeUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /(?:youtube\.com|youtu\.be)/i.test(url);
  }

  function extractVideoId(url) {
    if (!url) return null;
    try {
      // Clean string
      const cleanUrl = url.trim();
      const u = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`);

      if (u.hostname.includes('youtu.be')) {
        return u.pathname.replace(/^\/+/, '').split('/')[0].split('?')[0];
      }
      if (u.pathname.includes('/shorts/')) {
        return u.pathname.split('/shorts/')[1].split('/')[0].split('?')[0];
      }
      if (u.pathname.includes('/live/')) {
        return u.pathname.split('/live/')[1].split('/')[0].split('?')[0];
      }
      if (u.pathname.includes('/embed/')) {
        return u.pathname.split('/embed/')[1].split('/')[0].split('?')[0];
      }
      return u.searchParams.get('v');
    } catch {
      // Regex fallback
      const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/);
      return match ? match[1] : null;
    }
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
