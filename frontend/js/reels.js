/* reels.js — Reel downloader page logic */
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

  const speeds = [0.5, 1, 1.5, 2];
  let currentReel = null;

  // ─── Auto-fill from URL param ───────────────────────────────
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchReel(params.get('url'));
  }

  getBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!url) return;
    if (!url.includes('instagram.com')) {
      showToast('Please paste a valid Instagram URL', 'error');
      return;
    }
    history.replaceState({}, '', `/reels.html?url=${encodeURIComponent(url)}`);
    fetchReel(url);
  });

  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') getBtn.click(); });

  // ─── Paste handler ───────────────────────────────────────────
  urlInput.addEventListener('paste', () => {
    setTimeout(() => {
      if (urlInput.value.includes('instagram.com')) {
        getBtn.click();
      }
    }, 100);
  });

  async function fetchReel(url) {
    setState('loading');
    try {
      const data = await API.getReelByUrl(url);
      currentReel = data.reel;
      populateReel(currentReel);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Failed to fetch reel. Check the URL and try again.';
      setState('error');
    }
  }

  function populateReel(reel) {
    // Video
    if (reel.videoUrl) {
      reelVideo.src = reel.videoUrl;
      reelVideo.load();
    }

    // User info
    const userPic = document.getElementById('reel-user-pic');
    const username = document.getElementById('reel-username');
    const duration = document.getElementById('reel-duration');
    const caption  = document.getElementById('reel-caption');
    const statsEl  = document.getElementById('reel-stats');

    userPic.src = reel.userProfilePic || '';
    username.textContent = reel.username ? `@${reel.username}` : '';
    duration.textContent = reel.duration ? `⏱️ ${formatDuration(reel.duration)}` : '';
    caption.textContent  = reel.caption ? reel.caption.substring(0, 200) + (reel.caption.length > 200 ? '…' : '') : '';

    const stats = [];
    if (reel.likeCount)    stats.push(`❤️ ${formatNumber(reel.likeCount)} likes`);
    if (reel.commentCount) stats.push(`💬 ${formatNumber(reel.commentCount)} comments`);
    if (reel.viewCount)    stats.push(`▶️ ${formatNumber(reel.viewCount)} views`);
    statsEl.textContent = stats.join('  ·  ');

    // Speed controls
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

    // Download
    dlBtn.onclick = () => {
      DownloadManager.download(reel.videoUrl, `${reel.username || 'reel'}_${reel.id || 'video'}`, {
        type: 'reel',
        username: reel.username,
        thumbnailUrl: reel.thumbnailUrl,
      });
    };

    // Save to recent
    loadRecentDownloads();
  }

  // ─── Recent Downloads ────────────────────────────────────────
  function loadRecentDownloads() {
    const history = DownloadManager.getLocalHistory().filter(h => h.type === 'reel').slice(0, 4);
    const list    = document.getElementById('recent-reels-list');
    const section = document.getElementById('recent-reels-section');

    if (!history.length) { section.style.display = 'none'; return; }
    section.style.display = 'block';

    list.innerHTML = history.map(h => `
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:12px 16px;margin-bottom:8px">
        <img src="${h.thumbnailUrl || ''}" alt="" style="width:48px;height:48px;border-radius:8px;object-fit:cover;background:var(--bg-secondary)" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">@${h.username || 'unknown'}</div>
          <div style="font-size:11px;color:var(--text-muted)">${formatDate(h.downloadedAt)}</div>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="DownloadManager.download('${h.mediaUrl}', '${h.filename}')">⬇️</button>
      </div>
    `).join('');
  }

  function setState(state) {
    loadingDiv.classList.toggle('hidden', state !== 'loading');
    errorDiv.classList.toggle('hidden', state !== 'error');
    resultDiv.classList.toggle('hidden', state !== 'result');
    getBtn.classList.toggle('loading', state === 'loading');
    getBtn.disabled = state === 'loading';
  }

  loadRecentDownloads();
});
