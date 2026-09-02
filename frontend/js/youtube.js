/* ═══════════════════════════════════════════════════════════════
   youtube.js — YouTube Downloader Logic
   Features: Live Player, All Qualities, Thumbnail Download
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
  let isDownloading   = false; // prevent double-click duplicate downloads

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
  }, 150));

  function doFetch() {
    const url = urlInput.value.trim();
    if (!url) { urlInput.focus(); return; }
    if (!isYouTubeUrl(url)) {
      showToast('Please paste a valid YouTube URL', 'error'); return;
    }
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
      // Backend returns fields at top-level (data.title, data.thumbnail, …)
      // Map to the shape renderResult expects
      currentVideo = {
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
      errorMsg.textContent = err.message || 'Failed to fetch. Check the URL and try again.';
      setState('error');
    }
  }

  /* ════════════════════════════════════════════════════════════
     RENDER RESULT
  ════════════════════════════════════════════════════════════ */
  function renderResult(video) {
    // Extract video ID for embed
    const videoId = extractVideoId(urlInput.value.trim());

    /* ── Thumbnail ── */
    const thumb = document.getElementById('yt-thumb');
    if (video.thumbnail) {
      thumb.src = video.thumbnail;
      thumb.onerror = () => {
        // fallback to YouTube CDN thumbnail
        if (videoId) thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      };
    } else if (videoId) {
      thumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
    }

    /* ── Duration badge ── */
    const badge = document.getElementById('yt-duration-badge');
    badge.textContent = video.durationFmt || '';

    /* ── Live Player setup ── */
    setupPlayer(videoId, video.isLive);

    /* ── Title ── */
    document.getElementById('yt-title').textContent = video.title || 'YouTube Video';

    /* ── Meta ── */
    const meta = document.getElementById('yt-meta');
    const parts = [];
    if (video.channel)    parts.push(`<span class="yt-meta-item">📺 <b>${esc(video.channel)}</b></span>`);
    if (video.viewCount)  parts.push(`<span class="yt-meta-item">👁 ${fmtNum(video.viewCount)} views</span>`);
    if (video.uploadDate) parts.push(`<span class="yt-meta-item">📅 ${video.uploadDate}</span>`);
    if (video.isLive)     parts.push(`<span class="yt-meta-item"><span style="background:#ff0000;color:white;font-size:10px;font-weight:700;padding:2px 7px;border-radius:3px">🔴 LIVE</span></span>`);
    meta.innerHTML = parts.join('');

    /* ── Thumbnail Download strip ── */
    buildThumbStrip(videoId, video.thumbnail);

    /* ── Quality Grid ── */
    buildQualityGrid(video.qualities || [], video);

    /* ── History ── */
    loadHistory();
  }

  /* ════════════════════════════════════════════════════════════
     LIVE PLAYER
  ════════════════════════════════════════════════════════════ */
  function setupPlayer(videoId, isLive) {
    const playOverlay  = document.getElementById('yt-play-overlay');
    const playerView   = document.getElementById('yt-player-view');
    const thumbView    = document.getElementById('yt-thumb-view');
    const closeBtn     = document.getElementById('yt-close-player');
    const iframe       = document.getElementById('yt-iframe');

    if (!videoId) {
      playOverlay.style.display = 'none';
      return;
    }

    playOverlay.style.display = 'flex';

    // Click play → load YouTube iframe
    playOverlay.onclick = () => {
      if (playerOpen) return;
      // Use youtube-nocookie.com for better embed compatibility
      // origin param helps, enablejsapi for control
      const origin = encodeURIComponent(window.location.origin);
      const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1&origin=${origin}`;
      iframe.src = embedUrl;
      thumbView.style.display   = 'none';
      playOverlay.style.display = 'none';
      playerView.style.display  = 'block';
      closeBtn.style.display    = 'flex';
      playerOpen = true;

      // Handle embed errors — show "Watch on YouTube" fallback after 3s
      // (some videos block embedding on localhost/3rd party sites)
      const fallback  = document.getElementById('yt-embed-fallback');
      const watchLink = document.getElementById('yt-watch-link');
      if (fallback && watchLink) {
        watchLink.href = urlInput.value.trim();
        // Show fallback after 3s — if embed loaded fine, user won't need it
        // but it's always handy as a quick-launch button
        setTimeout(() => { fallback.style.display = 'block'; }, 3000);
      }
    };

    // Close player → restore thumbnail
    closeBtn.onclick = closePlayer;
  }

  function closePlayer() {
    const playerView   = document.getElementById('yt-player-view');
    const thumbView    = document.getElementById('yt-thumb-view');
    const playOverlay  = document.getElementById('yt-play-overlay');
    const closeBtn     = document.getElementById('yt-close-player');
    const iframe       = document.getElementById('yt-iframe');

    iframe.src = '';
    playerView.style.display  = 'none';
    thumbView.style.display   = 'block';
    playOverlay.style.display = 'flex';
    closeBtn.style.display    = 'none';
    playerOpen = false;
  }

  /* ════════════════════════════════════════════════════════════
     THUMBNAIL DOWNLOAD STRIP
  ════════════════════════════════════════════════════════════ */
  function buildThumbStrip(videoId, mainThumb) {
    const strip = document.getElementById('thumb-dl-strip');
    strip.innerHTML = '';

    const thumbOptions = [];

    // YouTube CDN thumbnails by quality
    if (videoId) {
      thumbOptions.push({ label: 'Max HD',  quality: 'maxresdefault',  url: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`  });
      thumbOptions.push({ label: 'HD',      quality: 'hqdefault',      url: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`      });
      thumbOptions.push({ label: 'Medium',  quality: 'mqdefault',      url: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`      });
      thumbOptions.push({ label: 'Default', quality: 'sddefault',      url: `https://img.youtube.com/vi/${videoId}/sddefault.jpg`      });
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
    showToast(`Downloading ${quality} thumbnail…`, 'download', 4000);

    // 1. Try server proxy endpoint with auto-fallback to highest available resolution
    try {
      const res = await fetch(`/api/youtube/thumbnail?videoId=${encodeURIComponent(videoId)}&quality=${encodeURIComponent(quality)}`);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 2000) {
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = `thumbnail_${videoId || 'yt'}_${quality}.jpg`;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
          showToast('Thumbnail downloaded! 🖼️', 'success');
          return;
        }
      }
    } catch (_) {}

    // 2. Direct CDN fallback chain
    const candidates = [
      imgUrl,
      `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    ];

    for (const url of candidates) {
      if (!url) continue;
      try {
        const res = await fetch(url);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 2000) {
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = `thumbnail_${videoId || 'yt'}_${quality}.jpg`;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
            showToast('Thumbnail downloaded! 🖼️', 'success');
            return;
          }
        }
      } catch (_) {}
    }

    showToast('Thumbnail download failed. Try another quality.', 'error');
  }

  /* ════════════════════════════════════════════════════════════
     QUALITY GRID
  ════════════════════════════════════════════════════════════ */
  function buildQualityGrid(qualities, video) {
    const grid = document.getElementById('quality-grid');
    grid.innerHTML = '';

    if (!qualities.length) {
      grid.innerHTML = '<p style="color:var(--text-muted);font-size:13px;grid-column:1/-1">No formats available for this video.</p>';
      return;
    }

    // Resolution label colour map
    const resColor = { '4K': '#7c3aed', '2160p': '#7c3aed', '1440p': '#0057d9', '1080p': '#0057d9', '720p': '#0284c7', '480p': '#0891b2', '360p': '#059669', '240p': '#6b7280', 'audio': '#059669' };

    qualities.forEach((q, idx) => {
      const isAudio = q.type === 'audio';
      const res = q.label;
      const color = isAudio ? '#059669' : (resColor[res] || '#0057d9');

      const btn = document.createElement('button');
      btn.className = `quality-btn${isAudio ? ' audio-btn' : ''}`;
      btn.setAttribute('data-idx', idx);
      btn.innerHTML = `
        <span class="quality-res-badge" style="background:${color}">${isAudio ? '🎵 MP3' : res}</span>
        <span class="quality-label">${isAudio ? 'Audio Only' : 'Video + Audio'}</span>
        <span class="quality-sub">${esc(q.quality || (isAudio ? 'Best quality' : res))}</span>
        ${q.size ? `<span class="quality-size">~${q.size}</span>` : ''}
      `;

      btn.addEventListener('click', () => selectQuality(btn, q, grid));

      // Auto-select first option
      if (idx === 0) {
        setTimeout(() => btn.click(), 50);
      }

      grid.appendChild(btn);
    });
  }

  function selectQuality(btn, q, grid) {
    grid.querySelectorAll('.quality-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedQuality = q;

    const isAudio = q.type === 'audio' || q.formatId === 'mp3_best';
    const ext = isAudio ? 'mp3' : 'mp4';
    const rawTitle = currentVideo?.title || (isAudio ? 'YouTube_Audio' : 'YouTube_Video');
    const safeTitle = rawTitle
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 80) || (isAudio ? 'YouTube_Audio' : 'YouTube_Video');
    const filename = `${safeTitle}.${ext}`;

    const url = urlInput.value.trim();
    const qs = new URLSearchParams({
      url,
      type: isAudio ? 'audio' : 'video',
      title: safeTitle,
      ...(q.formatId ? { formatId: q.formatId } : {}),
    });
    const downloadUrl = `/api/youtube/download?${qs.toString()}`;

    // Enable direct native download on the anchor button
    dlBtn.href = downloadUrl;
    dlBtn.setAttribute('download', filename);
    dlBtn.style.pointerEvents = 'auto';
    dlBtn.style.opacity = '1';
    dlBtn.style.background = isAudio ? '#059669' : 'var(--primary)';
    dlBtn.innerHTML = isAudio
      ? `🎵 Download Audio (${q.quality || 'MP3'})`
      : `⬇️ Download ${q.label} Video`;

    // Also update directLink
    const directLink = document.getElementById('yt-direct-dl-link');
    if (directLink) {
      directLink.href = downloadUrl;
      directLink.setAttribute('download', filename);
    }

    // Show selected info
    const infoEl = document.getElementById('selected-info');
    const labelEl = document.getElementById('selected-label');
    infoEl.style.display = 'block';
    labelEl.textContent = `${q.label} ${isAudio ? '(Audio/MP3)' : '(Video)'}`;
  }

  /* ════════════════════════════════════════════════════════════
     DOWNLOAD WITH REAL-TIME PROGRESS
  ════════════════════════════════════════════════════════════ */

  let downloadAbortCtrl = null;

  function setStepPill(step) {
    const s1 = document.getElementById('yt-step-1');
    const s2 = document.getElementById('yt-step-2');
    const s3 = document.getElementById('yt-step-3');
    if (!s1 || !s2 || !s3) return;

    if (step === 1) {
      s1.style.background = '#e0edff'; s1.style.color = 'var(--primary)'; s1.innerHTML = '<span class="step-num">1</span> ⚙️ Processing on Server';
      s2.style.background = '#f1f5f9'; s2.style.color = '#64748b'; s2.innerHTML = '<span class="step-num">2</span> ⬇️ Saving to Device';
      s3.style.background = '#f1f5f9'; s3.style.color = '#64748b'; s3.innerHTML = '<span class="step-num">3</span> ✅ Complete';
    } else if (step === 2) {
      s1.style.background = '#ecfdf5'; s1.style.color = '#059669'; s1.innerHTML = '✓ ⚙️ Processed';
      s2.style.background = '#e0edff'; s2.style.color = 'var(--primary)'; s2.innerHTML = '<span class="step-num">2</span> ⬇️ Saving to Device';
      s3.style.background = '#f1f5f9'; s3.style.color = '#64748b'; s3.innerHTML = '<span class="step-num">3</span> ✅ Complete';
    } else if (step === 3) {
      s1.style.background = '#ecfdf5'; s1.style.color = '#059669'; s1.innerHTML = '✓ ⚙️ Processed';
      s2.style.background = '#ecfdf5'; s2.style.color = '#059669'; s2.innerHTML = '✓ ⬇️ Transferred';
      s3.style.background = '#dcfce7'; s3.style.color = '#15803d'; s3.innerHTML = '🎉 Complete!';
    }
  }

  dlBtn.addEventListener('click', async (e) => {
    e.preventDefault();

    if (!currentVideo || !selectedQuality) {
      showToast('Please select a quality format first', 'warning');
      return;
    }

    if (isDownloading) {
      showToast('⏳ Download in progress, please wait…', 'warning', 3000);
      return;
    }

    const isAudio = selectedQuality.type === 'audio' || selectedQuality.formatId === 'mp3_best';
    const ext = isAudio ? 'mp3' : 'mp4';
    const rawTitle = currentVideo.title || (isAudio ? 'YouTube_Audio' : 'YouTube_Video');
    const safeTitle = rawTitle
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 80) || (isAudio ? 'YouTube_Audio' : 'YouTube_Video');
    const filename = `${safeTitle}.${ext}`;

    const url = urlInput.value.trim();
    const qs = new URLSearchParams({
      url,
      type: isAudio ? 'audio' : 'video',
      title: safeTitle,
      ...(selectedQuality.formatId ? { formatId: selectedQuality.formatId } : {}),
    });
    const downloadUrl = `/api/youtube/download?${qs.toString()}`;

    isDownloading = true;
    downloadAbortCtrl = new AbortController();

    const origHTML = dlBtn.innerHTML;
    dlBtn.innerHTML = `⏳ Processing ${selectedQuality.label}…`;
    dlBtn.style.pointerEvents = 'none';
    dlBtn.style.opacity = '0.7';

    showProgressUI(true);
    setStepPill(1);
    setProgress(-1, `Processing ${selectedQuality.label} with FFmpeg…`, filename, null, null, null, null, 1);

    const startTime = Date.now();

    try {
      const response = await fetch(downloadUrl, { signal: downloadAbortCtrl.signal });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Server responded with error ${response.status}`);
      }

      // Extract filename from header if available
      let finalFilename = filename;
      const disposition = response.headers.get('Content-Disposition');
      if (disposition) {
        const match = disposition.match(/filename="?([^";]+)"?/i);
        if (match && match[1]) {
          finalFilename = match[1].trim();
        }
      }

      const contentLengthHeader = response.headers.get('Content-Length');
      const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;

      setStepPill(2);
      setProgress(0, `Transferring to your device…`, finalFilename, totalBytes, 0, null, null, 2);

      // Read stream with actual byte progress
      const reader = response.body.getReader();
      const chunks = [];
      let receivedBytes = 0;
      let lastTime = Date.now();
      let lastBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        receivedBytes += value.length;

        const now = Date.now();
        const timeDiff = (now - lastTime) / 1000;
        let speed = 0;
        if (timeDiff >= 0.25) {
          speed = (receivedBytes - lastBytes) / timeDiff;
          lastTime = now;
          lastBytes = receivedBytes;
        }

        if (totalBytes > 0) {
          const pct = Math.min(99, Math.round((receivedBytes / totalBytes) * 100));
          const remainingSecs = speed > 0 ? Math.round((totalBytes - receivedBytes) / speed) : null;
          setProgress(pct, `Transferring to device (${pct}%)…`, finalFilename, totalBytes, receivedBytes, speed, remainingSecs, 2);
        } else {
          setProgress(-1, `Saving to device…`, finalFilename, null, receivedBytes, speed, null, 2);
        }
      }

      // Assemble blob
      const mimeType = isAudio ? 'audio/mpeg' : 'video/mp4';
      const blob = new Blob(chunks, { type: mimeType });

      // Trigger native download prompt in browser
      const blobUrl = URL.createObjectURL(blob);
      const tempA = document.createElement('a');
      tempA.style.display = 'none';
      tempA.href = blobUrl;
      tempA.download = finalFilename;
      document.body.appendChild(tempA);
      tempA.click();
      setTimeout(() => {
        document.body.removeChild(tempA);
        URL.revokeObjectURL(blobUrl);
      }, 30000);

      // Complete state
      setStepPill(3);
      setProgress(100, `Saved to Downloads folder!`, finalFilename, receivedBytes, receivedBytes, null, null, 3);
      showToast(`✅ "${finalFilename}" saved to Downloads folder!`, 'success', 8000);

      // Save to local history
      DownloadManager.saveToLocalHistory({
        type: 'youtube',
        platform: 'youtube',
        title: currentVideo.title,
        thumbnailUrl: currentVideo.thumbnail,
        mediaUrl: urlInput.value.trim(),
        quality: selectedQuality.label,
        filename: finalFilename,
        downloadedAt: new Date().toISOString(),
      });
      setTimeout(loadHistory, 500);

    } catch (err) {
      if (err.name === 'AbortError') {
        showToast('Download cancelled', 'warning');
        resetProgress('❌ Download cancelled.');
      } else {
        console.error('[Download Error]', err);
        showToast(err.message || 'Download failed. Please try another quality.', 'error', 7000);
        resetProgress(`❌ Error: ${err.message}`);
      }
    } finally {
      isDownloading = false;
      downloadAbortCtrl = null;
      dlBtn.innerHTML = origHTML;
      dlBtn.style.pointerEvents = 'auto';
      dlBtn.style.opacity = '1';
    }
  });

  document.getElementById('yt-cancel-btn')?.addEventListener('click', () => {
    if (downloadAbortCtrl) {
      downloadAbortCtrl.abort();
    } else {
      resetProgress('❌ Download cancelled.');
      showToast('Download cancelled', 'warning');
    }
  });

  /* ── Progress UI helpers ── */
  function showProgressUI(visible) {
    const wrap = document.getElementById('yt-progress-wrap');
    if (wrap) wrap.style.display = visible ? 'block' : 'none';
    if (visible) {
      wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function setProgress(pct, statusText, filename, totalBytes, receivedBytes, speedBps, etaSec, step = 1) {
    const bar         = document.getElementById('yt-progress-bar');
    const pctBadge    = document.getElementById('yt-prog-pct-badge');
    const statusTextEl= document.getElementById('yt-prog-status-text');
    const filenameEl  = document.getElementById('yt-prog-filename');
    const spinner     = document.getElementById('yt-prog-spinner');
    const dlEl        = document.getElementById('yt-prog-downloaded');
    const spEl        = document.getElementById('yt-prog-speed');
    const etaEl       = document.getElementById('yt-prog-eta');
    const shimmer     = document.getElementById('yt-prog-shimmer');
    const completeBox = document.getElementById('yt-complete-box');
    const cancelBtn   = document.getElementById('yt-cancel-btn');

    if (statusTextEl && statusText) statusTextEl.textContent = statusText;
    if (filenameEl && filename) filenameEl.textContent = filename;

    // Phase 3: Completed
    if (step === 3 || pct >= 100) {
      if (bar) {
        bar.style.width = '100%';
        bar.style.background = 'linear-gradient(90deg, #059669 0%, #10b981 100%)';
      }
      if (pctBadge) {
        pctBadge.textContent = '100%';
        pctBadge.style.background = '#059669';
      }
      if (spinner) spinner.style.display = 'none';
      if (shimmer) shimmer.style.display = 'none';
      if (completeBox) completeBox.style.display = 'block';
      if (cancelBtn) cancelBtn.style.display = 'none';
      if (spEl) spEl.style.display = 'none';
      if (etaEl) etaEl.style.display = 'none';
      if (dlEl && receivedBytes) {
        dlEl.textContent = `📦 ${(receivedBytes / 1024 / 1024).toFixed(1)} MB total`;
      }
      return;
    }

    // Phase 1 / 2: Active
    if (completeBox) completeBox.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'flex';
    if (spinner) spinner.style.display = 'inline-block';
    if (bar) bar.style.background = 'linear-gradient(90deg, #0057d9 0%, #0096ff 100%)';
    if (pctBadge) pctBadge.style.background = 'var(--primary)';

    // Indeterminate / Step 1 (FFmpeg server processing)
    if (pct < 0 || step === 1) {
      if (bar) {
        bar.style.width = '35%';
        bar.style.transition = 'none';
        bar.style.animation = 'indeterminate 1.5s ease-in-out infinite';
      }
      if (pctBadge) pctBadge.textContent = '…';
      if (dlEl) dlEl.textContent = '⚙️ Merging streams on server…';
      if (spEl) spEl.style.display = 'none';
      if (etaEl) etaEl.style.display = 'none';
      if (shimmer) shimmer.style.display = 'block';
      return;
    }

    // Step 2 (Streaming bytes to device)
    if (bar) {
      bar.style.animation = '';
      bar.style.transition = 'width 0.25s ease';
      bar.style.width = `${pct}%`;
    }
    if (pctBadge) pctBadge.textContent = `${pct}%`;
    if (shimmer) shimmer.style.display = pct >= 100 ? 'none' : 'block';

    // Metrics
    if (dlEl) {
      const recvMB  = receivedBytes != null ? (receivedBytes / 1024 / 1024).toFixed(1) + ' MB' : '0 MB';
      const totalMB = totalBytes    > 0     ? (totalBytes    / 1024 / 1024).toFixed(1) + ' MB' : '? MB';
      dlEl.textContent = `📦 ${recvMB} / ${totalMB}`;
    }

    if (spEl) {
      if (speedBps != null && speedBps > 0) {
        spEl.style.display = 'inline-block';
        if (speedBps >= 1024 * 1024) {
          spEl.textContent = `⚡ ${(speedBps / 1024 / 1024).toFixed(1)} MB/s`;
        } else {
          spEl.textContent = `⚡ ${(speedBps / 1024).toFixed(0)} KB/s`;
        }
      } else {
        spEl.style.display = 'none';
      }
    }

    if (etaEl) {
      if (etaSec != null && etaSec > 0) {
        etaEl.style.display = 'inline-block';
        if (etaSec < 60) etaEl.textContent = `⏱️ ${etaSec}s remaining`;
        else             etaEl.textContent = `⏱️ ${Math.ceil(etaSec / 60)}m remaining`;
      } else {
        etaEl.style.display = 'none';
      }
    }
  }

  function resetProgress(msg) {
    showProgressUI(false);
    const bar = document.getElementById('yt-progress-bar');
    if (bar) { bar.style.width = '0%'; bar.style.animation = ''; }
    if (msg) showToast(msg, 'warning');
  }

  function showSuccessBanner(msg) {
    // Handled cleanly in setProgress step 3
  }

  /** Parse "~45.3 MB" or "12.1 KB" strings into bytes */
  function parseSize(sizeStr) {
    if (!sizeStr) return 0;
    const m = sizeStr.replace('~', '').trim().match(/([\d.]+)\s*(MB|KB|GB|B)/i);
    if (!m) return 0;
    const v = parseFloat(m[1]);
    const u = m[2].toUpperCase();
    if (u === 'GB') return Math.round(v * 1024 * 1024 * 1024);
    if (u === 'MB') return Math.round(v * 1024 * 1024);
    if (u === 'KB') return Math.round(v * 1024);
    return Math.round(v);
  }

  /* ════════════════════════════════════════════════════════════
     HISTORY
  ════════════════════════════════════════════════════════════ */
  function loadHistory() {
    const all     = DownloadManager.getLocalHistory().filter(h => h.platform === 'youtube').slice(0, 5);
    const list    = document.getElementById('yt-history-list');
    const section = document.getElementById('yt-history-section');
    if (!all.length) { section.style.display = 'none'; return; }
    section.style.display = 'block';
    list.innerHTML = all.map(h => `
      <div class="yt-history-item" onclick="document.getElementById('yt-url-input').value='${esc(h.mediaUrl)}'; document.getElementById('get-yt-btn').click()">
        <img src="${h.thumbnailUrl||''}" style="width:72px;height:40px;border-radius:5px;object-fit:cover;flex-shrink:0;background:#f1f5f9" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-primary)">${esc(h.title||'YouTube Video')}</div>
          <div style="font-size:11px;color:var(--text-muted)">${h.quality||''} · ${fmtDate(h.downloadedAt)}</div>
        </div>
        <span style="font-size:11px;color:var(--primary);white-space:nowrap">▶ Load</span>
      </div>
    `).join('');
  }

  /* ════════════════════════════════════════════════════════════
     STATE MANAGEMENT
  ════════════════════════════════════════════════════════════ */
  function setState(state) {
    loadingDiv.classList.toggle('hidden', state !== 'loading');
    errorDiv.classList.toggle('hidden',   state !== 'error');
    resultDiv.classList.toggle('hidden',  state !== 'result');
    getBtn.classList.toggle('loading',    state === 'loading');
    getBtn.disabled = state === 'loading';
    if (state !== 'result') closePlayer();
  }

  /* ════════════════════════════════════════════════════════════
     HELPERS
  ════════════════════════════════════════════════════════════ */
  function isYouTubeUrl(url) {
    return /(?:youtube\.com|youtu\.be)/.test(url);
  }

  function extractVideoId(url) {
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtu.be'))    return u.pathname.slice(1).split('?')[0];
      if (u.pathname.includes('/shorts/'))    return u.pathname.split('/shorts/')[1]?.split('?')[0];
      return u.searchParams.get('v');
    } catch { return null; }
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

  // Init history on load
  loadHistory();
});
