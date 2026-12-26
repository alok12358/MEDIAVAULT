/* dashboard.js */
document.addEventListener('DOMContentLoaded', async () => {
  if (!Auth.isLoggedIn()) {
    window.location.href = '/login.html?next=/dashboard.html';
    return;
  }

  // Panel navigation
  document.querySelectorAll('.dash-nav-btn[data-panel]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.dash-nav-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.dash-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`panel-${btn.dataset.panel}`).classList.add('active');

      if (btn.dataset.panel === 'history') loadHistory();
      if (btn.dataset.panel === 'saved')   loadSaved();
      if (btn.dataset.panel === 'local')   loadLocalHistory();
    });
  });

  // Load overview
  loadOverview();
  const recent = document.getElementById('overview-recent-list');
  const items = DownloadManager.getLocalHistory().slice(0, 3);
  if (!items.length) recent.textContent = 'No recent downloads in this browser.';
  for (const item of items) {
    const row = document.createElement('p');
    row.textContent = (item.filename || item.title || item.type || 'Media') + ' · ' + formatDate(item.downloadedAt);
    row.style.overflowWrap = 'anywhere';
    recent.appendChild(row);
  }

  async function loadOverview() {
    try {
      const [me, saved] = await Promise.all([API.getMe(), API.getSaved()]);
      const u = me.user;
      document.getElementById('stat-total-dl').textContent = formatNumber(u.downloadCount || 0);
      document.getElementById('stat-saved').textContent = saved.saved?.length || 0;
      document.getElementById('stat-member-since').textContent = u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : '—';
    } catch { /* ignore */ }
  }

  async function loadHistory() {
    const loadingEl = document.getElementById('history-loading');
    const listEl    = document.getElementById('history-list');
    const emptyEl   = document.getElementById('history-empty');

    loadingEl.style.display = 'block';
    listEl.innerHTML = '';

    try {
      const data = await API.getHistory();
      const history = data.history || [];
      loadingEl.style.display = 'none';

      if (!history.length) { emptyEl.classList.remove('hidden'); return; }
      emptyEl.classList.add('hidden');

      history.forEach(item => {
        const div = document.createElement('div');
        div.className = 'history-item';
        div.innerHTML = `
          <img src="${item.thumbnailUrl || ''}" alt="" style="width:52px;height:52px;border-radius:8px;object-fit:cover;background:var(--bg-secondary);flex-shrink:0" onerror="this.style.display='none'" />
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:600">@${item.username || 'unknown'} <span class="badge badge-${item.type==='reel'?'purple':item.type==='story'?'green':'blue'} badge-sm">${item.type}</span></div>
            <div style="font-size:11px;color:var(--text-muted)">${formatDate(item.downloadedAt)}</div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="DownloadManager.download('${item.mediaUrl}', '${item.filename || ''}')">⬇️ Re-download</button>
        `;
        listEl.appendChild(div);
      });
    } catch (err) {
      loadingEl.style.display = 'none';
      listEl.innerHTML = `<div class="error-state"><p>Failed to load history: ${err.message}</p></div>`;
    }
  }

  async function loadSaved() {
    const loadingEl = document.getElementById('saved-loading');
    const gridEl    = document.getElementById('saved-grid');
    const emptyEl   = document.getElementById('saved-empty');

    loadingEl.style.display = 'block';
    gridEl.innerHTML = '';

    try {
      const data = await API.getSaved();
      const saved = data.saved || [];
      loadingEl.style.display = 'none';

      if (!saved.length) { emptyEl.classList.remove('hidden'); return; }
      emptyEl.classList.add('hidden');

      saved.forEach(p => {
        const card = document.createElement('div');
        card.className = 'saved-profile-card animate-fadeInUp';
        card.innerHTML = `
          <img src="${p.profilePicUrl || ''}" alt="@${p.username}" style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid var(--border-accent)" onerror="this.style.background='var(--bg-secondary)'" />
          <div style="font-size:13px;font-weight:700">@${p.username}</div>
          <div style="font-size:11px;color:var(--text-muted)">${formatNumber(p.followersCount)} followers</div>
          <div style="display:flex;gap:4px;width:100%">
            <a href="/profile.html?u=${p.username}" class="btn btn-primary btn-sm" style="flex:1;font-size:11px">View</a>
            <button class="btn btn-danger btn-sm" style="font-size:11px" onclick="unsaveProfile('${p.username}', this.closest('.saved-profile-card'))">✕</button>
          </div>
        `;
        gridEl.appendChild(card);
      });
    } catch (err) {
      loadingEl.style.display = 'none';
      gridEl.innerHTML = `<div class="error-state"><p>Failed: ${err.message}</p></div>`;
    }
  }

  window.unsaveProfile = async (username, card) => {
    try {
      await API.unsaveProfile(username);
      card.style.opacity = '0';
      card.style.transform = 'scale(0.8)';
      setTimeout(() => card.remove(), 300);
      showToast('Profile removed from saved', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  function loadLocalHistory() {
    const listEl  = document.getElementById('local-history-list');
    const emptyEl = document.getElementById('local-empty');
    const history = DownloadManager.getLocalHistory();

    listEl.innerHTML = '';
    if (!history.length) { emptyEl.classList.remove('hidden'); return; }
    emptyEl.classList.add('hidden');

    history.forEach(item => {
      const div = document.createElement('div');
      div.className = 'history-item';
      div.innerHTML = `
        <img src="${item.thumbnailUrl || ''}" alt="" style="width:52px;height:52px;border-radius:8px;object-fit:cover;flex-shrink:0" onerror="this.style.display='none'" />
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600">@${item.username || 'unknown'} <span class="badge badge-purple">${item.type || 'media'}</span></div>
          <div style="font-size:11px;color:var(--text-muted)">${formatDate(item.downloadedAt)}</div>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="DownloadManager.download('${item.mediaUrl}', '${item.filename || ''}')">⬇️</button>
      `;
      listEl.appendChild(div);
    });
  }

  document.getElementById('clear-local-btn')?.addEventListener('click', () => {
    DownloadManager.clearLocalHistory();
    loadLocalHistory();
    showToast('Local history cleared', 'success');
  });
});
