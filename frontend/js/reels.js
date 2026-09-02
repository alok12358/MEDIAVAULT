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
    history.replaceState({}, '', `/reels.html?url=${encodeURIComponent(url)}`);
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
      if (!currentReel || !currentReel.videoUrl) {
        throw new Error('Video stream not found or reel is from a private account');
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

    // Download button with guaranteed audio track
    if (dlBtn) {
      dlBtn.onclick = () => {
        const safeName = `${reel.username || 'reel'}_${reel.id || Date.now()}`;
        const inputUrl = document.getElementById('reel-url-input')?.value?.trim() || '';

        if (inputUrl && inputUrl.includes('instagram.com')) {
          const originalText = dlBtn.innerHTML;
          dlBtn.innerHTML = '⏳ Preparing HD Video...';
          dlBtn.style.pointerEvents = 'none';

          const audioDownloadEndpoint = `/api/reels/download?url=${encodeURIComponent(inputUrl)}&title=${encodeURIComponent(safeName)}`;
          const a = document.createElement('a');
          a.href = audioDownloadEndpoint;
          a.setAttribute('download', `${safeName}.mp4`);
          document.body.appendChild(a);
          a.click();

          if (window.showToast) window.showToast('Starting HD download with sound... 🚀', 'download', 6000);

          setTimeout(() => {
            dlBtn.innerHTML = originalText;
            dlBtn.style.pointerEvents = 'auto';
            if (document.body.contains(a)) document.body.removeChild(a);
          }, 3500);
        } else if (reel.videoUrl) {
          DownloadManager.download(reel.videoUrl, safeName, {
            type: 'reel',
            username: reel.username,
            thumbnailUrl: reel.thumbnailUrl,
          });
        }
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
