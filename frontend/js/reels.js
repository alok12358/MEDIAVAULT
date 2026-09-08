/* ═══════════════════════════════════════════════════════════════
   MediaVault — reels.js
   Instagram Reels Downloader & Mobile HD Player
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput    = document.getElementById('reel-url-input');
  const getBtn      = document.getElementById('get-reel-btn');
  const loadingDiv  = document.getElementById('reel-loading');
  const errorDiv    = document.getElementById('reel-error');
  const errorMsg    = document.getElementById('reel-error-msg');
  const resultDiv   = document.getElementById('reel-result');
  const reelVideo   = document.getElementById('reel-video');
  const speedBar    = document.getElementById('speed-bar');
  const dlBtn       = document.getElementById('download-reel-btn');

  const speeds = [0.5, 1, 1.25, 1.5, 2];
  let currentReel = null;

  // ─── Auto-fill from URL param ───────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchReel(params.get('url'));
  }

  getBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!url) { urlInput.focus(); return; }
    if (!url.includes('instagram.com')) {
      showToast('Please paste a valid Instagram Reel URL', 'error');
      return;
    }
    history.replaceState({}, '', `${window.location.pathname}?url=${encodeURIComponent(url)}`);
    fetchReel(url);
  });

  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') getBtn.click(); });

  urlInput.addEventListener('paste', () => {
    setTimeout(() => {
      if (urlInput.value.includes('instagram.com')) {
        getBtn.click();
      }
    }, 120);
  });

  async function fetchReel(url) {
    setState('loading');
    try {
      const data = await API.getReelByUrl(url);
      currentReel = data.reel;
      if (!currentReel) {
        throw new Error('Could not fetch reel data. The reel may be from a private account or the URL is invalid.');
      }
      // If videoUrl is a download endpoint (not a direct stream), still allow download
      if (!currentReel.videoUrl) {
        throw new Error('Video stream not found. This reel may be from a private account or region-restricted.');
      }
      populateReel(currentReel);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Failed to fetch reel. Check the URL and try again.';
      setState('error');
    }
  }

  function populateReel(reel) {
    // Video preview with sound support
    if (reel.videoUrl) {
      reelVideo.src = reel.videoUrl;
      reelVideo.setAttribute('playsinline', 'true');
      reelVideo.setAttribute('controls', 'true');
      reelVideo.muted = false; // ensure sound is enabled on user playback
      reelVideo.load();
    }

    // User info
    const userPic = document.getElementById('reel-user-pic');
    const username = document.getElementById('reel-username');
    const duration = document.getElementById('reel-duration');
    const caption  = document.getElementById('reel-caption');
    const statsEl  = document.getElementById('reel-stats');

    if (userPic) userPic.src = reel.userProfilePic || '';
    if (username) username.textContent = reel.username ? `@${reel.username}` : '@instagram_user';
    if (duration) duration.textContent = reel.duration ? `⏱️ ${formatDuration(reel.duration)}` : '';
    if (caption) caption.textContent  = reel.caption ? (reel.caption.substring(0, 200) + (reel.caption.length > 200 ? '…' : '')) : '';

    if (statsEl) {
      const stats = [];
      if (reel.likeCount)    stats.push(`❤️ ${formatNumber(reel.likeCount)} likes`);
      if (reel.commentCount) stats.push(`💬 ${formatNumber(reel.commentCount)} comments`);
      if (reel.viewCount)    stats.push(`▶️ ${formatNumber(reel.viewCount)} views`);
      statsEl.textContent = stats.length ? stats.join('  ·  ') : 'HD Instagram Reel with Audio';
    }

    // Speed controls
    if (speedBar) {
      speedBar.innerHTML = '<span style="font-size:11px;color:var(--text-muted);margin-right:4px">Speed:</span>';
      speeds.forEach(s => {
        const btn = document.createElement('button');
        btn.className = `speed-btn${s === 1 ? ' active' : ''}`;
        btn.textContent = `${s}x`;
        btn.addEventListener('click', () => {
          reelVideo.playbackRate = s;
          speedBar.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        });
        speedBar.appendChild(btn);
      });
    }

    // Hashtags rendering
    const hashtagsContainer = document.getElementById('reel-hashtags');
    if (hashtagsContainer) {
      hashtagsContainer.innerHTML = '';
      if (Array.isArray(reel.hashtags) && reel.hashtags.length > 0) {
        reel.hashtags.slice(0, 8).forEach(tag => {
          const pill = document.createElement('span');
          pill.style.cssText = 'font-size:11px; background:rgba(99,102,241,0.12); color:var(--primary); padding:3px 8px; border-radius:12px; cursor:pointer; font-weight:600;';
          pill.textContent = tag;
          pill.title = 'Click to copy hashtag';
          pill.onclick = () => {
            navigator.clipboard.writeText(tag).then(() => {
              if (window.showToast) window.showToast(`Copied ${tag}!`, 'success', 2000);
            });
          };
          hashtagsContainer.appendChild(pill);
        });
      }
    }

    // 1. Download Video button with guaranteed audio track
    if (dlBtn) {
      dlBtn.onclick = () => {
        const safeName = `${reel.username || 'reel'}_${reel.id || Date.now()}`;
        const inputUrl = document.getElementById('reel-url-input')?.value?.trim() || '';

        const originalText = dlBtn.innerHTML;
        dlBtn.innerHTML = '⏳ Downloading HD Video...';
        dlBtn.style.pointerEvents = 'none';

        const directUrl = (reel.videoUrl && !reel.videoUrl.startsWith('/api/')) ? reel.videoUrl : '';
        const targetMediaUrl = directUrl || inputUrl || reel.videoUrl;

        const downloadEndpoint = (reel.videoUrl && reel.videoUrl.startsWith('/api/'))
          ? reel.videoUrl
          : `/api/reels/download?url=${encodeURIComponent(targetMediaUrl)}&title=${encodeURIComponent(safeName)}`;

        const a = document.createElement('a');
        a.href = downloadEndpoint;
        a.setAttribute('download', `${safeName}.mp4`);
        document.body.appendChild(a);
        a.click();

        if (window.showToast) window.showToast('Starting HD Video download with audio... 🚀', 'download', 5000);

        setTimeout(() => {
          dlBtn.innerHTML = originalText;
          dlBtn.style.pointerEvents = 'auto';
          if (document.body.contains(a)) document.body.removeChild(a);
        }, 3000);
      };
    }

    // 2. Download MP3 Audio button
    const audioBtn = document.getElementById('download-audio-btn');
    if (audioBtn) {
      audioBtn.onclick = () => {
        const safeName = `${reel.username || 'reel'}_${reel.id || Date.now()}_audio`;
        const inputUrl = document.getElementById('reel-url-input')?.value?.trim() || '';
        const directUrl = (reel.videoUrl && !reel.videoUrl.startsWith('/api/')) ? reel.videoUrl : '';
        const targetAudioUrl = directUrl || inputUrl || reel.videoUrl;
        const audioUrl = `/api/reels/audio?url=${encodeURIComponent(targetAudioUrl)}&title=${encodeURIComponent(safeName)}`;

        const a = document.createElement('a');
        a.href = audioUrl;
        a.setAttribute('download', `${safeName}.mp3`);
        document.body.appendChild(a);
        a.click();

        if (window.showToast) window.showToast('Extracting Studio MP3 Audio... 🎵', 'download', 5000);
        setTimeout(() => {
          if (document.body.contains(a)) document.body.removeChild(a);
        }, 2000);
      };
    }

    // 3. Download HD Cover Thumbnail button
    const thumbBtn = document.getElementById('download-thumb-btn');
    if (thumbBtn) {
      thumbBtn.onclick = () => {
        const targetImg = reel.thumbnailUrl || reel.imageUrl;
        if (!targetImg) {
          if (window.showToast) window.showToast('Thumbnail not available', 'error');
          return;
        }
        const safeName = `${reel.username || 'reel'}_${reel.id || Date.now()}_cover.jpg`;
        const a = document.createElement('a');
        a.href = targetImg;
        a.target = '_blank';
        a.setAttribute('download', safeName);
        document.body.appendChild(a);
        a.click();
        if (window.showToast) window.showToast('Cover Image opening/downloading... 🖼️', 'success');
        setTimeout(() => {
          if (document.body.contains(a)) document.body.removeChild(a);
        }, 2000);
      };
    }

    // 4. Copy Caption & Hashtags button
    const copyCaptionBtn = document.getElementById('copy-caption-btn');
    if (copyCaptionBtn) {
      copyCaptionBtn.onclick = () => {
        const textToCopy = reel.caption || '';
        if (!textToCopy) {
          if (window.showToast) window.showToast('No caption found on this reel', 'info');
          return;
        }
        navigator.clipboard.writeText(textToCopy).then(() => {
          if (window.showToast) window.showToast('Caption & Hashtags copied to clipboard! 📋', 'success', 3000);
        }).catch(() => {
          if (window.showToast) window.showToast('Could not access clipboard', 'error');
        });
      };
    }

    // Share & QR Buttons
    const shareBtn = document.getElementById('share-reel-btn');
    if (shareBtn) {
      shareBtn.onclick = () => {
        if (window.shareMedia) {
          window.shareMedia(`@${reel.username || 'user'} Instagram Reel`, window.location.href);
        }
      };
    }

    const qrBtn = document.getElementById('qr-reel-btn');
    if (qrBtn) {
      qrBtn.onclick = () => {
        if (window.showMediaQR) {
          window.showMediaQR(window.location.href, `@${reel.username || 'user'} Instagram Reel`);
        }
      };
    }

    loadRecentDownloads();
  }

  // ─── Recent Downloads ────────────────────────────────────────
  function loadRecentDownloads() {
    const history = DownloadManager.getLocalHistory().filter(h => h.type === 'reel').slice(0, 4);
    const list    = document.getElementById('recent-reels-list');
    const section = document.getElementById('recent-reels-section');

    if (!section || !list) return;
    if (!history.length) { section.style.display = 'none'; return; }
    section.style.display = 'block';

    list.innerHTML = history.map(h => `
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:10px 14px;margin-bottom:8px">
        <img src="${h.thumbnailUrl || ''}" alt="" style="width:44px;height:44px;border-radius:8px;object-fit:cover;background:var(--bg-secondary);flex-shrink:0" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">@${h.username || 'user'}</div>
          <div style="font-size:11px;color:var(--text-muted)">${formatDate(h.downloadedAt)} · HD MP4 with Audio</div>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="DownloadManager.download('${h.mediaUrl}', '${h.filename}')" title="Download again">⬇️</button>
      </div>
    `).join('');
  }

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv)   errorDiv.classList.toggle('hidden', state !== 'error');
    if (resultDiv)  resultDiv.classList.toggle('hidden', state !== 'result');
    if (getBtn) {
      getBtn.classList.toggle('loading', state === 'loading');
      getBtn.disabled = state === 'loading';
    }
  }

  loadRecentDownloads();
});
