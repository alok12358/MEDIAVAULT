/**
 * MediaVault — blog-admin.js v31.0
 * Admin CMS Controller: Auth, Editor, Stats, Analytics, Newsletter, Categories
 * Keyboard shortcut: Ctrl+S to save
 */

'use strict';

// ─── State ───────────────────────────────────────────────────────────────────
const ADM_TOKEN_KEY = 'mediavault_admin_token';
let admToken = localStorage.getItem(ADM_TOKEN_KEY) || '';
let admCurrentEditId = null;
let admSearchTimer = null;
let admSelectedPosts = new Set();
let admViewsChart = null;
let admCatChart = null;
let admPlatformDonutChart = null;
let admFormatDonutChart = null;
let admTrendDays = 30;
let admAutoPollInterval = null;
let admJwtIssuedAt = null; // for session countdown

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  admCheckAuth();
  admInitDraftSystem();

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      const editorPane = document.getElementById('adm-pane-editor');
      if (editorPane && editorPane.classList.contains('active')) {
        e.preventDefault();
        admHandleSave();
      }
    }
  });
});

// ─── Toast Notification System ───────────────────────────────────────────────
function admToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('adm-toast-container');
  if (!container) return;

  const icons = { success: '✅', error: '❌', warn: '⚠️', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `adm-toast ${type}`;
  toast.innerHTML = `
    <span class="adm-toast-icon">${icons[type] || 'ℹ️'}</span>
    <span class="adm-toast-body">${message}</span>
    <button class="adm-toast-close" onclick="this.parentElement.remove()">✕</button>
  `;

  container.appendChild(toast);
  setTimeout(() => { if (toast.parentElement) toast.remove(); }, duration);
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
async function admCheckAuth() {
  const loginScreen = document.getElementById('adm-login-screen');
  const shell = document.getElementById('adm-shell');

  if (!admToken) {
    if (loginScreen) loginScreen.style.display = 'flex';
    return;
  }

  try {
    const res = await fetch('/api/admin/me', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success && data.admin) {
      if (loginScreen) loginScreen.style.display = 'none';
      if (shell) shell.style.display = 'flex';

      const userEl = document.getElementById('adm-user-name');
      if (userEl) userEl.textContent = data.admin.username;
      const settingsUserEl = document.getElementById('adm-settings-user');
      if (settingsUserEl) settingsUserEl.textContent = data.admin.username;

      // Parse JWT for session countdown
      try {
        const payload = JSON.parse(atob(admToken.split('.')[1]));
        const expiresAt = payload.exp * 1000;
        const remaining = Math.max(0, Math.round((expiresAt - Date.now()) / 3600000));
        const countdown = document.getElementById('adm-session-countdown');
        if (countdown) countdown.textContent = `${remaining}h`;
      } catch (_) {}

      // Load initial real telemetry & dashboard data
      admLoadOverviewCards();
      admLoadStats();
      admLoadPosts();
      admLoadHealth();
      admLoadSystemMetrics();
      admLoadActivityStream(10);

      // Start automatic live background telemetry polling (every 15s)
      if (!admAutoPollInterval) {
        admAutoPollInterval = setInterval(admBackgroundPoll, 15000);
      }
    } else {
      localStorage.removeItem(ADM_TOKEN_KEY);
      admToken = '';
      if (loginScreen) loginScreen.style.display = 'flex';
    }
  } catch (err) {
    console.error('[Admin] Auth check failed:', err);
    if (loginScreen) loginScreen.style.display = 'flex';
  }
}

window.admHandleLogin = async function() {
  const userInput = document.getElementById('adm-login-user');
  const passInput = document.getElementById('adm-login-pass');
  const errorEl = document.getElementById('adm-login-error');
  const btn = document.getElementById('adm-login-btn');

  if (!userInput || !passInput) return;
  const username = userInput.value.trim();
  const password = passInput.value.trim();
  if (!username || !password) return;

  if (errorEl) errorEl.style.display = 'none';
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying...'; }

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (data.success && data.token) {
      admToken = data.token;
      localStorage.setItem(ADM_TOKEN_KEY, data.token);
      admCheckAuth();
    } else {
      if (errorEl) {
        errorEl.textContent = data.error || 'Invalid credentials. Try again.';
        errorEl.style.display = 'block';
      }
    }
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = 'Network error. Please try again.';
      errorEl.style.display = 'block';
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Sign In to CMS →'; }
  }
};

// Expose globally for HTML onclick
window.admHandleLogin = window.admHandleLogin;

window.admHandleLogout = function() {
  if (admAutoPollInterval) {
    clearInterval(admAutoPollInterval);
    admAutoPollInterval = null;
  }
  localStorage.removeItem(ADM_TOKEN_KEY);
  admToken = '';
  const shell = document.getElementById('adm-shell');
  const loginScreen = document.getElementById('adm-login-screen');
  if (shell) shell.style.display = 'none';
  if (loginScreen) loginScreen.style.display = 'flex';
  admToast('Signed out successfully.', 'info');
};

// ─── Pane Switcher ────────────────────────────────────────────────────────────
const PANE_TITLES = {
  overview: 'Command Overview',
  analytics: 'Analytics & Dynamic Donut Charts',
  activity: 'Live Activity Stream',
  posts: 'All Articles',
  editor: 'Article Editor',
  categories: 'Categories',
  engine: 'Engine Monitor & Diagnostics',
  settings: 'Settings & Monetization',
  newsletter: 'Newsletter'
};

window.admSwitchPane = function(paneName) {
  const panes = ['overview', 'analytics', 'activity', 'posts', 'editor', 'categories', 'engine', 'settings', 'newsletter'];

  panes.forEach(p => {
    const el = document.getElementById(`adm-pane-${p}`);
    if (el) el.classList.toggle('active', p === paneName);

    const btn = document.getElementById(`adm-navbtn-${p}`);
    if (btn) btn.classList.toggle('active', p === paneName);
  });

  const titleEl = document.getElementById('adm-page-title');
  if (titleEl) titleEl.textContent = PANE_TITLES[paneName] || paneName;

  // Close mobile sidebar
  const sidebar = document.getElementById('adm-sidebar');
  if (sidebar) sidebar.classList.remove('open');

  // Load data for specific panes
  if (paneName === 'overview') {
    admLoadOverviewCards();
    admLoadStats();
    admLoadActivityStream(5);
  }
  if (paneName === 'analytics') admLoadAnalytics();
  if (paneName === 'activity') admLoadActivityStream(50);
  if (paneName === 'engine') admLoadSystemMetrics();
  if (paneName === 'newsletter') admLoadSubscribers();
  if (paneName === 'categories' || paneName === 'editor') admLoadCategories();
  if (paneName === 'settings') {
    admLoadSettings();
    admLoadHealth();
  }
};

// ─── Stats ────────────────────────────────────────────────────────────────────
window.admLoadStats = async function() {
  try {
    const res = await fetch('/api/admin/blog/stats', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success && data.stats) {
      const s = data.stats;
      setText('stat-total', s.totalPosts || 0);
      setText('stat-published', s.publishedPosts || 0);
      setText('stat-drafts', s.draftPosts || 0);
      setText('stat-views', (s.totalViews || 0).toLocaleString());

      // Render top posts overview table
      const tbody = document.getElementById('adm-top-posts');
      if (tbody && Array.isArray(s.topPosts)) {
        if (s.topPosts.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" class="adm-empty"><div class="adm-empty-icon">📝</div><div class="adm-empty-text">No articles yet</div><div class="adm-empty-sub">Create your first article!</div></td></tr>`;
          return;
        }
        tbody.innerHTML = s.topPosts.map((p, i) => `
          <tr>
            <td style="font-weight:800; color:var(--adm-primary); font-size:16px;">${i + 1}</td>
            <td class="col-title">
              <strong>${escHtml(p.title)}</strong>
              <small>/blog/${escHtml(p.slug)}</small>
            </td>
            <td><span class="adm-badge ${p.status || 'published'}">${p.status || 'published'}</span></td>
            <td style="font-weight:800; color:var(--adm-primary);">${(p.views || 0).toLocaleString()}</td>
            <td>
              <div class="adm-flex">
                <button class="adm-btn adm-btn-ghost adm-btn-xs" onclick="admEditPost('${p.id}')">✏️ Edit</button>
                <a href="/blog/${p.slug}" target="_blank" class="adm-btn adm-btn-ghost adm-btn-xs">🌐</a>
              </div>
            </td>
          </tr>
        `).join('');
      }

      // Analytics top5 if visible
      const top5 = document.getElementById('adm-top5-list');
      if (top5 && Array.isArray(s.topPosts)) {
        top5.innerHTML = s.topPosts.map((p, i) => `
          <div style="display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid var(--adm-border-soft);">
            <span style="font-size:18px; font-weight:900; color:var(--adm-primary); width:24px; text-align:center;">${i+1}</span>
            <div style="flex:1; min-width:0;">
              <div style="font-weight:700; font-size:12.5px; color:var(--adm-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escHtml(p.title)}</div>
              <div style="font-size:11px; color:var(--adm-text-muted);">${(p.views||0).toLocaleString()} views</div>
            </div>
          </div>
        `).join('');
      }

      // Category chart data
      if (s.categoryCounts && admCatChart) {
        const labels = Object.keys(s.categoryCounts);
        const values = Object.values(s.categoryCounts);
        admCatChart.data.labels = labels;
        admCatChart.data.datasets[0].data = values;
        admCatChart.update();
      }
    }
  } catch (err) {
    console.error('[Admin] Stats error:', err);
  }

  // Load subscriber count
  admLoadSubCount();
};

async function admLoadSubCount() {
  try {
    const res = await fetch('/api/admin/newsletter/subscribers', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      const count = data.total || (Array.isArray(data.subscribers) ? data.subscribers.length : 0);
      setText('stat-subs', count);
      setText('adm-sub-badge', count);
    }
  } catch (_) {}
}

// ─── Real-Time Telemetry & Overview Cards ─────────────────────────────────────
window.admLoadOverviewCards = async function() {
  try {
    const res = await fetch('/api/admin/analytics/overview', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success) {
      const totalDl = (data.totalDownloads || 0).toLocaleString();
      const todayDl = (data.todayDownloads || 0).toLocaleString();
      const totalVw = (data.totalViews || 0).toLocaleString();
      const totalArt = (data.totalArticles || 0).toLocaleString();
      const totalSub = (data.totalSubscribers || 0).toLocaleString();

      setText('stat-downloads', totalDl);
      setText('kpi-total-downloads', totalDl);
      setText('stat-today-downloads', todayDl);
      setText('kpi-today-downloads', todayDl);
      setText('stat-views', totalVw);
      setText('kpi-total-views', totalVw);
      setText('stat-published', totalArt);
      setText('kpi-total-posts', totalArt);
      setText('stat-subs', totalSub);
      setText('kpi-total-subs', totalSub);

      // Top bar & badge status
      const cdpStatusEl = document.getElementById('stat-cdp-status');
      const cdpBadge = document.getElementById('kpi-cdp-badge');
      const topStatus = document.getElementById('adm-top-status-text');
      const topPulse = document.getElementById('adm-top-pulse');
      if (data.cdpOnline) {
        if (cdpStatusEl) {
          cdpStatusEl.textContent = 'Online';
          cdpStatusEl.style.color = 'var(--adm-success)';
        }
        if (cdpBadge) {
          cdpBadge.textContent = 'ONLINE';
          cdpBadge.style.color = 'var(--adm-success)';
          cdpBadge.style.borderColor = 'rgba(34,197,94,0.3)';
          cdpBadge.style.background = 'rgba(34,197,94,0.1)';
        }
        if (topStatus) topStatus.textContent = 'Live System Online · CDP Scraper Ready';
        if (topPulse) topPulse.style.background = 'var(--adm-success)';
      } else {
        if (cdpStatusEl) {
          cdpStatusEl.textContent = 'Standby';
          cdpStatusEl.style.color = 'var(--adm-warning)';
        }
        if (cdpBadge) {
          cdpBadge.textContent = 'STANDBY';
          cdpBadge.style.color = 'var(--adm-warning)';
          cdpBadge.style.borderColor = 'rgba(234,179,8,0.3)';
          cdpBadge.style.background = 'rgba(234,179,8,0.1)';
        }
        if (topStatus) topStatus.textContent = 'Scraper Standby · Fallback Engine Active';
        if (topPulse) topPulse.style.background = 'var(--adm-warning)';
      }

      // Overview platform progress bars
      const barWrap = document.getElementById('adm-overview-platform-bars');
      if (barWrap && data.platforms) {
        const total = Object.values(data.platforms).reduce((a, b) => a + b, 0);
        const platforms = [
          { key: 'instagram', name: 'Instagram', color: '#E1306C' },
          { key: 'youtube', name: 'YouTube', color: '#FF0000' },
          { key: 'tiktok', name: 'TikTok', color: '#06B6D4' },
          { key: 'facebook', name: 'Facebook', color: '#1877F2' },
          { key: 'twitter', name: 'Twitter/X', color: '#38BDF8' },
          { key: 'pinterest', name: 'Pinterest', color: '#E60023' },
        ];
        barWrap.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:12px;">
            ${platforms.map(p => {
              const count = data.platforms[p.key] || 0;
              const pct = total > 0 ? Math.round((count / total) * 100) : 0;
              return `
                <div>
                  <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
                    <span style="font-weight:600; color:var(--adm-text); display:flex; align-items:center; gap:6px;">
                      <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${p.color};"></span>
                      ${p.name}
                    </span>
                    <span style="color:var(--adm-text-sec); font-family:monospace;">${count.toLocaleString()} (${pct}%)</span>
                  </div>
                  <div style="background:var(--adm-surface2); border-radius:99px; height:7px; overflow:hidden;">
                    <div style="width:${pct}%; background:${p.color}; height:100%; border-radius:99px; transition:width 0.8s ease;"></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    }
  } catch (err) {
    console.error('[Admin] Overview cards error:', err);
  }
};

// ─── Real-Time Analytics & Dynamic Animated Donuts ───────────────────────────
window.admLoadAnalytics = async function(days = admTrendDays) {
  admTrendDays = days;
  try {
    const [overviewRes, trendsRes, statsRes] = await Promise.all([
      fetch('/api/admin/analytics/overview', { headers: { 'Authorization': `Bearer ${admToken}` } }),
      fetch(`/api/admin/analytics/daily-trends?days=${days}`, { headers: { 'Authorization': `Bearer ${admToken}` } }),
      fetch('/api/admin/blog/stats', { headers: { 'Authorization': `Bearer ${admToken}` } })
    ]);

    const overviewData = await overviewRes.json();
    const trendsData = await trendsRes.json();
    const statsData = await statsRes.json();

    // 1. Time-Series Trend Line Chart (Pure Real Data from dailyStats)
    const trendCtx = document.getElementById('adm-views-chart');
    if (trendCtx && trendsData.success && Array.isArray(trendsData.trends)) {
      const trends = trendsData.trends;
      const labels = trends.map(t => {
        const parts = t.date.split('-');
        if (parts.length === 3) {
          const d = new Date(parts[0], parts[1] - 1, parts[2]);
          return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        }
        return t.date;
      });
      const downloadsData = trends.map(t => t.downloads || 0);
      const viewsData = trends.map(t => t.views || 0);

      if (admViewsChart) {
        admViewsChart.data.labels = labels;
        admViewsChart.data.datasets[0].data = downloadsData;
        admViewsChart.data.datasets[1].data = viewsData;
        admViewsChart.update();
      } else {
        admViewsChart = new Chart(trendCtx, {
          type: 'line',
          data: {
            labels,
            datasets: [
              {
                label: 'Media Downloads',
                data: downloadsData,
                borderColor: '#ec4899',
                backgroundColor: 'rgba(236, 72, 153, 0.14)',
                borderWidth: 2.5,
                pointRadius: 3.5,
                pointHoverRadius: 7,
                pointBackgroundColor: '#ec4899',
                pointBorderColor: '#ffffff',
                tension: 0.38,
                fill: true
              },
              {
                label: 'Page Views',
                data: viewsData,
                borderColor: '#4f8bff',
                backgroundColor: 'rgba(79, 139, 255, 0.08)',
                borderWidth: 2,
                pointRadius: 3,
                pointHoverRadius: 6,
                pointBackgroundColor: '#4f8bff',
                pointBorderColor: '#ffffff',
                tension: 0.38,
                fill: true
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
              mode: 'index',
              intersect: false
            },
            plugins: {
              legend: {
                display: true,
                position: 'top',
                align: 'end',
                labels: {
                  color: '#94a3b8',
                  font: { size: 12, weight: '600' },
                  boxWidth: 12,
                  usePointStyle: true
                }
              },
              tooltip: {
                backgroundColor: '#161d33',
                borderColor: '#232d4a',
                borderWidth: 1,
                titleColor: '#e2e8f0',
                bodyColor: '#94a3b8',
                padding: 10
              }
            },
            scales: {
              x: {
                ticks: { color: '#64748b', font: { size: 11 } },
                grid: { color: 'rgba(255, 255, 255, 0.04)' }
              },
              y: {
                beginAtZero: true,
                ticks: { color: '#64748b', font: { size: 11 }, precision: 0 },
                grid: { color: 'rgba(255, 255, 255, 0.04)' }
              }
            }
          }
        });
      }
    }

    // 2. Animated Donut 1: Platform Share
    const pCanvas = document.getElementById('adm-platform-donut');
    if (pCanvas && overviewData.success && overviewData.platforms) {
      const platforms = overviewData.platforms;
      const platformMeta = [
        { key: 'instagram', name: 'Instagram', color: '#E1306C' },
        { key: 'youtube', name: 'YouTube', color: '#FF0000' },
        { key: 'tiktok', name: 'TikTok', color: '#06B6D4' },
        { key: 'facebook', name: 'Facebook', color: '#1877F2' },
        { key: 'twitter', name: 'Twitter/X', color: '#38BDF8' },
        { key: 'pinterest', name: 'Pinterest', color: '#E60023' },
      ];

      const labels = platformMeta.map(p => p.name);
      const values = platformMeta.map(p => platforms[p.key] || 0);
      const total = values.reduce((a, b) => a + b, 0);

      // Center readout
      setText('donut-platforms-total', total.toLocaleString());

      // Legend chips
      const legendEl = document.getElementById('adm-platform-donut-legend');
      if (legendEl) {
        legendEl.innerHTML = platformMeta.map(p => {
          const val = platforms[p.key] || 0;
          const pct = total > 0 ? Math.round((val / total) * 100) : 0;
          return `
            <div class="adm-legend-chip">
              <span class="adm-legend-dot" style="background:${p.color}; box-shadow:0 0 8px ${p.color}66;"></span>
              <span class="adm-legend-name">${p.name}</span>
              <strong class="adm-legend-val">${val.toLocaleString()}</strong>
              <span class="adm-legend-pct">${pct}%</span>
            </div>
          `;
        }).join('');
      }

      const chartLabels = total > 0 ? labels : ['Waiting for first download...'];
      const chartValues = total > 0 ? values : [1];
      const chartColors = total > 0 ? platformMeta.map(p => p.color) : ['rgba(255, 255, 255, 0.08)'];

      if (admPlatformDonutChart) {
        admPlatformDonutChart.data.labels = chartLabels;
        admPlatformDonutChart.data.datasets[0].data = chartValues;
        admPlatformDonutChart.data.datasets[0].backgroundColor = chartColors;
        admPlatformDonutChart.update();
      } else {
        admPlatformDonutChart = new Chart(pCanvas, {
          type: 'doughnut',
          data: {
            labels: chartLabels,
            datasets: [{
              data: chartValues,
              backgroundColor: chartColors,
              borderColor: '#111627',
              borderWidth: 3,
              hoverOffset: total > 0 ? 12 : 0,
              hoverBorderColor: '#ffffff',
              hoverBorderWidth: 2
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '72%',
            animation: {
              animateRotate: true,
              animateScale: true,
              duration: 1200,
              easing: 'easeOutQuart'
            },
            plugins: {
              legend: { display: false },
              tooltip: {
                backgroundColor: '#161d33',
                borderColor: '#232d4a',
                borderWidth: 1,
                titleColor: '#e2e8f0',
                bodyColor: '#94a3b8',
                padding: 10,
                callbacks: {
                  label: function(ctx) {
                    if (total === 0) return ' Live tracking active: 0 downloads so far';
                    const val = ctx.raw || 0;
                    const sum = ctx.dataset.data.reduce((a, b) => a + b, 0);
                    const pct = sum > 0 ? Math.round((val / sum) * 100) : 0;
                    return ` ${ctx.label}: ${val.toLocaleString()} downloads (${pct}%)`;
                  }
                }
              }
            }
          }
        });
      }
    }

    // 3. Animated Donut 2: Media Format Ratio
    const fCanvas = document.getElementById('adm-format-donut');
    if (fCanvas && overviewData.success && overviewData.formats) {
      const formats = overviewData.formats;
      const formatMeta = [
        { key: 'mp4', name: 'MP4 Video', color: '#6366F1' },
        { key: 'mp3', name: 'MP3 Audio', color: '#10B981' },
        { key: 'jpg', name: 'JPG Photo', color: '#F59E0B' },
        { key: 'carousel', name: 'Carousel Pack', color: '#EC4899' },
      ];

      const labels = formatMeta.map(f => f.name);
      const values = formatMeta.map(f => formats[f.key] || 0);
      const total = values.reduce((a, b) => a + b, 0);

      // Center readout
      setText('donut-formats-total', total.toLocaleString());

      // Legend chips
      const legendEl = document.getElementById('adm-format-donut-legend');
      if (legendEl) {
        legendEl.innerHTML = formatMeta.map(f => {
          const val = formats[f.key] || 0;
          const pct = total > 0 ? Math.round((val / total) * 100) : 0;
          return `
            <div class="adm-legend-chip">
              <span class="adm-legend-dot" style="background:${f.color}; box-shadow:0 0 8px ${f.color}66;"></span>
              <span class="adm-legend-name">${f.name}</span>
              <strong class="adm-legend-val">${val.toLocaleString()}</strong>
              <span class="adm-legend-pct">${pct}%</span>
            </div>
          `;
        }).join('');
      }

      const fChartLabels = total > 0 ? labels : ['Waiting for first download...'];
      const fChartValues = total > 0 ? values : [1];
      const fChartColors = total > 0 ? formatMeta.map(f => f.color) : ['rgba(255, 255, 255, 0.08)'];

      if (admFormatDonutChart) {
        admFormatDonutChart.data.labels = fChartLabels;
        admFormatDonutChart.data.datasets[0].data = fChartValues;
        admFormatDonutChart.data.datasets[0].backgroundColor = fChartColors;
        admFormatDonutChart.update();
      } else {
        admFormatDonutChart = new Chart(fCanvas, {
          type: 'doughnut',
          data: {
            labels: fChartLabels,
            datasets: [{
              data: fChartValues,
              backgroundColor: fChartColors,
              borderColor: '#111627',
              borderWidth: 3,
              hoverOffset: total > 0 ? 12 : 0,
              hoverBorderColor: '#ffffff',
              hoverBorderWidth: 2
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '72%',
            animation: {
              animateRotate: true,
              animateScale: true,
              duration: 1300,
              easing: 'easeOutQuart'
            },
            plugins: {
              legend: { display: false },
              tooltip: {
                backgroundColor: '#161d33',
                borderColor: '#232d4a',
                borderWidth: 1,
                titleColor: '#e2e8f0',
                bodyColor: '#94a3b8',
                padding: 10,
                callbacks: {
                  label: function(ctx) {
                    if (total === 0) return ' Live tracking active: 0 files processed so far';
                    const val = ctx.raw || 0;
                    const sum = ctx.dataset.data.reduce((a, b) => a + b, 0);
                    const pct = sum > 0 ? Math.round((val / sum) * 100) : 0;
                    return ` ${ctx.label}: ${val.toLocaleString()} files (${pct}%)`;
                  }
                }
              }
            }
          }
        });
      }
    }

    // 4. Articles by Category Donut
    const catCtx = document.getElementById('adm-cat-chart');
    if (catCtx && statsData.success && statsData.stats && statsData.stats.categoryCounts) {
      const catLabels = Object.keys(statsData.stats.categoryCounts);
      const catValues = Object.values(statsData.stats.categoryCounts);
      const colors = ['#4f8bff','#22c55e','#eab308','#a855f7','#06b6d4','#f97316'];

      if (admCatChart) {
        admCatChart.data.labels = catLabels;
        admCatChart.data.datasets[0].data = catValues;
        admCatChart.update();
      } else {
        admCatChart = new Chart(catCtx, {
          type: 'doughnut',
          data: {
            labels: catLabels,
            datasets: [{
              data: catValues,
              backgroundColor: colors,
              borderWidth: 2,
              borderColor: '#111627',
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                position: 'bottom',
                labels: { color: '#94a3b8', font: { size: 11 }, padding: 12 }
              }
            }
          }
        });
      }
    }
  } catch (err) {
    console.error('[Admin] Analytics error:', err);
  }
};

window.admLoadAnalyticsChart = window.admLoadAnalytics;

window.admSetTrendFilter = function(days) {
  admTrendDays = days;
  [30, 14, 7].forEach(d => {
    const b = document.getElementById(`trend-filter-${d}`);
    if (b) b.classList.toggle('active', d === days);
  });
  admLoadAnalytics(days);
};

// ─── Live Activity Stream ─────────────────────────────────────────────────────
window.admLoadActivityStream = async function(limit = 50) {
  try {
    const res = await fetch(`/api/admin/analytics/activity?limit=${limit}`, {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success && Array.isArray(data.activity)) {
      const act = data.activity;

      const countEl = document.getElementById('adm-activity-count');
      if (countEl) countEl.textContent = `Showing last ${act.length} operations`;

      // Full activity table
      const fullTbody = document.getElementById('adm-activity-table-body');
      if (fullTbody) {
        if (act.length === 0) {
          fullTbody.innerHTML = `<tr><td colspan="6" class="adm-empty"><div class="adm-empty-icon">📜</div><div class="adm-empty-text">No download activity recorded yet</div><div class="adm-empty-sub">Activity will appear live here as visitors download media.</div></td></tr>`;
        } else {
          fullTbody.innerHTML = act.map(item => {
            const timeStr = new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            const dateStr = new Date(item.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
            const platClass = (item.platform || 'ig').toLowerCase();
            const statusBadge = item.status === 'completed'
              ? '<span class="adm-badge published">✓ Completed</span>'
              : '<span class="adm-badge draft">✕ Failed</span>';
            const formatPill = `<span style="display:inline-block; padding:2px 7px; font-size:11px; font-weight:700; border-radius:4px; background:rgba(99,102,241,0.15); color:#818cf8; text-transform:uppercase;">${escHtml(item.format || 'mp4')}</span>`;
            return `
              <tr>
                <td style="font-size:11.5px; color:var(--adm-text-sec); white-space:nowrap;">
                  <strong>${timeStr}</strong> <span style="font-size:10px; opacity:0.7;">${dateStr}</span>
                </td>
                <td><span class="adm-badge ${platClass}">${escHtml(item.platform || 'General')}</span></td>
                <td style="max-width:280px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escHtml(item.title || item.operation)}">
                  <strong>${escHtml(item.title || item.operation || 'Download')}</strong>
                </td>
                <td>${formatPill}</td>
                <td style="font-family:monospace; font-size:11.5px; color:var(--adm-text-sec);">${item.durationMs || 0} ms</td>
                <td>${statusBadge}</td>
              </tr>
            `;
          }).join('');
        }
      }

      // Overview snippet (top 5)
      const overviewTbody = document.getElementById('adm-overview-recent-body');
      if (overviewTbody) {
        const top5 = act.slice(0, 5);
        if (top5.length === 0) {
          overviewTbody.innerHTML = `<tr><td colspan="4" class="adm-empty">No recent activity</td></tr>`;
        } else {
          overviewTbody.innerHTML = top5.map(item => {
            const timeStr = new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const platClass = (item.platform || 'ig').toLowerCase();
            const statusBadge = item.status === 'completed' ? '🟢' : '🔴';
            return `
              <tr>
                <td><span class="adm-badge ${platClass}">${escHtml(item.platform || 'IG')}</span></td>
                <td style="max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(item.title || item.operation)}</td>
                <td style="font-size:11px; color:var(--adm-text-sec); white-space:nowrap;">${timeStr}</td>
                <td>${statusBadge}</td>
              </tr>
            `;
          }).join('');
        }
      }
    }
  } catch (err) {
    console.error('[Admin] Activity stream error:', err);
  }
};

// ─── Engine Monitor & System Diagnostics ──────────────────────────────────────
window.admLoadSystemMetrics = async function() {
  try {
    const res = await fetch('/api/admin/system/metrics', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      // Memory
      if (data.memory) {
        setText('metric-heap-val', `${data.memory.heapUsedMB} MB`);
        setText('metric-heap-sub', `Total Heap: ${data.memory.heapTotalMB} MB · RSS: ${data.memory.rssMB} MB`);
        const pct = Math.min(100, Math.round((data.memory.heapUsedMB / Math.max(1, data.memory.heapTotalMB)) * 100));
        const bar = document.getElementById('metric-heap-bar');
        if (bar) bar.style.width = `${pct}%`;
      }
      // Uptime
      if (data.uptime) {
        setText('metric-uptime-val', `${data.uptime.hours}h ${data.uptime.minutes}m ${data.uptime.seconds}s`);
      }
      if (data.os) {
        setText('metric-os-sub', `Node.js on ${data.os.platform} (${data.os.freeMemGB}GB free / ${data.os.totalMemGB}GB RAM)`);
      }
      // CDP
      const cdpVal = document.getElementById('metric-cdp-val');
      if (cdpVal) {
        if (data.cdp && data.cdp.online) {
          cdpVal.textContent = 'Active (Online)';
          cdpVal.style.color = 'var(--adm-success)';
        } else {
          cdpVal.textContent = 'Disconnected';
          cdpVal.style.color = 'var(--adm-danger)';
        }
      }
      // Temp Storage
      if (data.tempStorage) {
        setText('metric-temp-size', `${data.tempStorage.totalSizeMB} MB`);
        setText('metric-temp-count', `${data.tempStorage.fileCount} cached download files`);
      }
      // Engines
      if (data.engines) {
        setText('metric-ytdlp-status', data.engines.ytdlp || 'Active');
        setText('metric-ffmpeg-status', data.engines.ffmpeg || 'Active');
      }
      // Cookies
      if (data.cookies) {
        const cStatus = document.getElementById('metric-cookies-status');
        const cSub = document.getElementById('metric-cookies-sub');
        if (cStatus) {
          cStatus.textContent = data.cookies.exists ? `Active (${data.cookies.count} cookies)` : 'Missing';
          cStatus.style.color = data.cookies.exists ? 'var(--adm-success)' : 'var(--adm-warning)';
        }
        if (cSub) {
          cSub.textContent = `Netscape format · ${data.cookies.count} parsed session cookies`;
        }
      }
    }
  } catch (err) {
    console.error('[Admin] System metrics error:', err);
  }
};

// ─── Control Actions (Cookies Sync & Purge Temp) ──────────────────────────────
window.admTriggerCookieSync = async function() {
  const btn = document.getElementById('btn-sync-cookies');
  if (btn) { btn.disabled = true; btn.textContent = '🔄 Syncing with Chrome CDP...'; }
  try {
    const res = await fetch('/api/admin/system/sync-cookies', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      admToast(`Cookies synchronized successfully! ${data.cookiesCount || 0} active cookies exported.`, 'success');
      admLoadSystemMetrics();
    } else {
      admToast(`Cookie sync notice: ${data.message || data.error}`, 'warn');
    }
  } catch (err) {
    admToast('Failed to connect to cookie sync engine.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Sync Cookies Now'; }
  }
};

window.admTriggerTempClean = async function() {
  const btn = document.getElementById('btn-clean-temp');
  if (btn) { btn.disabled = true; btn.textContent = '🧹 Cleaning storage...'; }
  try {
    const res = await fetch('/api/admin/system/clean-temp', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      const freedMB = ((data.freedBytes || 0) / (1024 * 1024)).toFixed(2);
      admToast(`Cleaned ${data.deletedFiles || 0} files. Reclaimed ${freedMB} MB!`, 'success');
      admLoadSystemMetrics();
    } else {
      admToast(data.error || 'Clean temp storage completed', 'info');
    }
  } catch (err) {
    admToast('Clean temp storage error.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🧹 Clean Temp Storage'; }
  }
};

// ─── Settings & Monetization ──────────────────────────────────────────────────
window.admLoadSettings = async function() {
  try {
    const res = await fetch('/api/admin/settings', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success && data.settings) {
      const s = data.settings;
      setVal('setting-adsense-id', s.adsensePublisherId || '');
      setVal('setting-ratelimit', s.rateLimitPerMin || 30);
      const adEl = document.getElementById('setting-adsense-enable');
      if (adEl) adEl.checked = Boolean(s.adsenseEnabled);
      const maintEl = document.getElementById('setting-maintenance');
      if (maintEl) maintEl.checked = Boolean(s.maintenanceMode);
    }
  } catch (err) {
    console.error('[Admin] Settings load error:', err);
  }
};

window.admSaveSettings = async function() {
  const adsensePublisherId = document.getElementById('setting-adsense-id')?.value.trim() || '';
  const rateLimitPerMin = parseInt(document.getElementById('setting-ratelimit')?.value, 10) || 30;
  const adsenseEnabled = Boolean(document.getElementById('setting-adsense-enable')?.checked);
  const maintenanceMode = Boolean(document.getElementById('setting-maintenance')?.checked);

  try {
    const res = await fetch('/api/admin/settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${admToken}`
      },
      body: JSON.stringify({
        adsensePublisherId,
        rateLimitPerMin,
        adsenseEnabled,
        maintenanceMode
      })
    });
    const data = await res.json();
    if (data.success) {
      admToast('Settings saved and applied live!', 'success');
    } else {
      admToast(data.error || 'Failed to save settings.', 'error');
    }
  } catch (err) {
    admToast('Network error saving settings.', 'error');
  }
};

// ─── Global Sync & Background Polling ─────────────────────────────────────────
window.admRefreshAll = async function() {
  admToast('Synchronizing all metrics with server...', 'info', 1500);
  await Promise.all([
    admLoadOverviewCards(),
    admLoadStats(),
    admLoadSystemMetrics(),
    admLoadActivityStream(25),
  ]);
  const activePane = document.querySelector('.adm-pane.active')?.id?.replace('adm-pane-', '');
  if (activePane === 'analytics') await admLoadAnalytics();
  admToast('All telemetry data synchronized live ✓', 'success');
};

window.admBackgroundPoll = function() {
  if (document.hidden || !admToken) return;
  admLoadOverviewCards();
  admLoadSystemMetrics();
  const activePane = document.querySelector('.adm-pane.active')?.id?.replace('adm-pane-', '');
  if (activePane === 'activity') {
    admLoadActivityStream(50);
  } else if (activePane === 'overview') {
    admLoadActivityStream(5);
  }
};

// ─── Posts Table ──────────────────────────────────────────────────────────────
window.admLoadPosts = async function() {
  const tbody = document.getElementById('adm-posts-body');
  const countEl = document.getElementById('adm-post-count');
  const status = document.getElementById('adm-filter-status')?.value || 'all';
  const search = document.getElementById('adm-search-input')?.value.trim() || '';

  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--adm-text-muted);">Loading articles...</td></tr>`;

  try {
    let url = `/api/admin/blog/posts?status=${encodeURIComponent(status)}&limit=100`;
    if (search) url += `&search=${encodeURIComponent(search)}`;

    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success && Array.isArray(data.posts)) {
      if (countEl) countEl.textContent = data.pagination ? data.pagination.total : data.posts.length;

      if (data.posts.length === 0) {
        tbody.innerHTML = `
          <tr><td colspan="8">
            <div class="adm-empty">
              <div class="adm-empty-icon">🔍</div>
              <div class="adm-empty-text">No articles found</div>
              <div class="adm-empty-sub">Try adjusting the filters or create a new article</div>
            </div>
          </td></tr>`;
        return;
      }

      tbody.innerHTML = data.posts.map(p => {
        const date = new Date(p.updatedAt || p.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const isSelected = admSelectedPosts.has(p.id);
        return `
          <tr>
            <td><input type="checkbox" class="adm-post-check" data-id="${p.id}" onchange="admToggleSelect('${p.id}', this)" ${isSelected ? 'checked' : ''} /></td>
            <td class="col-title">
              <strong>${escHtml(p.title)}</strong>
              <small>/blog/${escHtml(p.slug)}</small>
              ${p.isFeatured ? '<span class="adm-badge featured" style="margin-top:3px; display:inline-block;">⭐ Featured</span>' : ''}
            </td>
            <td style="font-size:12px;">${escHtml(p.category || 'General')}</td>
            <td style="font-size:12px;">${escHtml(p.author || 'Team')}</td>
            <td style="font-weight:700; color:var(--adm-primary);">${(p.views || 0).toLocaleString()}</td>
            <td><span class="adm-badge ${p.status || 'published'}">${p.status || 'published'}</span></td>
            <td style="font-size:11px; color:var(--adm-text-muted); white-space:nowrap;">${date}</td>
            <td>
              <div class="adm-flex" style="gap:4px;">
                <button class="adm-btn adm-btn-ghost adm-btn-xs" onclick="admEditPost('${p.id}')">✏️</button>
                <button class="adm-btn adm-btn-ghost adm-btn-xs" onclick="admToggleStatus('${p.id}')">${p.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                <button class="adm-btn adm-btn-ghost adm-btn-xs" onclick="admDuplicatePost('${p.id}')">📋</button>
                <a href="/blog/${p.slug}" target="_blank" class="adm-btn adm-btn-ghost adm-btn-xs">🌐</a>
                <button class="adm-btn adm-btn-danger adm-btn-xs" onclick="admDeletePost('${p.id}')">🗑️</button>
              </div>
            </td>
          </tr>`;
      }).join('');
    }
  } catch (err) {
    console.error('[Admin] Load posts error:', err);
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--adm-danger);">Failed to load articles.</td></tr>`;
  }
};

window.admDebounceSearch = function() {
  clearTimeout(admSearchTimer);
  admSearchTimer = setTimeout(admLoadPosts, 300);
};

// ─── Bulk Selection ───────────────────────────────────────────────────────────
window.admToggleSelect = function(id, checkbox) {
  if (checkbox.checked) admSelectedPosts.add(id);
  else admSelectedPosts.delete(id);
  admUpdateBulkBar();
};

window.admToggleSelectAll = function(masterCheckbox) {
  const checkboxes = document.querySelectorAll('.adm-post-check');
  checkboxes.forEach(cb => {
    cb.checked = masterCheckbox.checked;
    const id = cb.dataset.id;
    if (masterCheckbox.checked) admSelectedPosts.add(id);
    else admSelectedPosts.delete(id);
  });
  admUpdateBulkBar();
};

function admUpdateBulkBar() {
  const bar = document.getElementById('adm-bulk-bar');
  const countEl = document.getElementById('adm-selected-count');
  if (!bar) return;
  if (admSelectedPosts.size > 0) {
    bar.classList.add('visible');
    if (countEl) countEl.textContent = `${admSelectedPosts.size} selected`;
  } else {
    bar.classList.remove('visible');
  }
}

window.admClearBulk = function() {
  admSelectedPosts.clear();
  document.querySelectorAll('.adm-post-check').forEach(cb => cb.checked = false);
  const all = document.getElementById('adm-select-all');
  if (all) all.checked = false;
  admUpdateBulkBar();
};

window.admBulkAction = async function(action) {
  if (admSelectedPosts.size === 0) return;
  const ids = [...admSelectedPosts];

  if (action === 'delete') {
    if (!confirm(`Delete ${ids.length} articles permanently?`)) return;
  }

  let successes = 0;
  for (const id of ids) {
    try {
      if (action === 'delete') {
        const res = await fetch(`/api/admin/blog/posts/${id}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${admToken}` }
        });
        const d = await res.json();
        if (d.success) successes++;
      } else {
        // publish or draft — use toggle only if current status doesn't match
        const res = await fetch(`/api/admin/blog/posts/${id}`, {
          headers: { 'Authorization': `Bearer ${admToken}` }
        });
        const d = await res.json();
        if (d.success && d.post) {
          const current = d.post.status;
          if ((action === 'publish' && current !== 'published') ||
              (action === 'draft' && current !== 'draft')) {
            await fetch(`/api/admin/blog/posts/${id}/toggle-status`, {
              method: 'PATCH',
              headers: { 'Authorization': `Bearer ${admToken}` }
            });
          }
          successes++;
        }
      }
    } catch (_) {}
  }

  admToast(`Bulk ${action}: ${successes}/${ids.length} completed`, 'success');
  admClearBulk();
  admLoadPosts();
  admLoadStats();
};

// ─── Post CRUD ────────────────────────────────────────────────────────────────
window.admEditPost = async function(id) {
  try {
    const res = await fetch(`/api/admin/blog/posts/${id}`, {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success && data.post) {
      const p = data.post;
      admCurrentEditId = p.id;

      setVal('adm-edit-id', p.id);
      setVal('adm-title', p.title || '');
      setVal('adm-slug', p.slug || '');
      setVal('adm-excerpt', p.excerpt || '');
      setVal('adm-content', p.content || '');
      setVal('adm-status', p.status || 'published');
      document.getElementById('adm-featured').checked = Boolean(p.isFeatured);
      setVal('adm-category', p.category || 'tech-tutorials');
      setVal('adm-tags', Array.isArray(p.tags) ? p.tags.join(', ') : (p.tags || ''));
      setVal('adm-cover', p.coverImage || '');
      setVal('adm-author', p.author || 'MediaVault Team');
      setVal('adm-role', p.authorRole || 'Content Specialist');

      if (p.seo) {
        setVal('adm-seo-title', p.seo.metaTitle || '');
        setVal('adm-seo-desc', p.seo.metaDescription || '');
        setVal('adm-seo-kw', p.seo.keywords || '');
        setVal('adm-seo-schema', p.seo.schemaType || 'BlogPosting');
        setVal('adm-seo-canonical', p.seo.canonicalUrl || '');
        setVal('adm-seo-og-image', p.seo.ogImage || '');
      } else {
        setVal('adm-seo-schema', 'BlogPosting');
        setVal('adm-seo-canonical', '');
        setVal('adm-seo-og-image', '');
      }

      setText('adm-editor-heading', '✍️ Edit Blog Post');
      setText('adm-editor-subtext', `Editing: ${p.title}`);
      document.getElementById('adm-save-btn').textContent = '💾 Update Blog Post';

      admUpdateCoverPreview();
      admUpdateSerp();
      admUpdateWordCount();
      admCalculateSeoScore();
      admSwitchPane('editor');
    }
  } catch (err) {
    admToast('Could not load post for editing.', 'error');
  }
};

window.admToggleStatus = async function(id) {
  try {
    const res = await fetch(`/api/admin/blog/posts/${id}/toggle-status`, {
      method: 'PATCH',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      admToast(`Post ${data.post.status === 'published' ? 'published' : 'unpublished'} ✓`, 'success');
      admLoadPosts();
      admLoadStats();
    } else {
      admToast(data.error || 'Failed to toggle status.', 'error');
    }
  } catch (_) {
    admToast('Network error.', 'error');
  }
};

window.admDeletePost = async function(id) {
  if (!confirm('Permanently delete this article?')) return;
  try {
    const res = await fetch(`/api/admin/blog/posts/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      admToast('Article deleted.', 'success');
      admLoadPosts();
      admLoadStats();
    } else {
      admToast(data.error || 'Failed to delete.', 'error');
    }
  } catch (_) {
    admToast('Network error.', 'error');
  }
};

window.admDuplicatePost = async function(id) {
  try {
    const res = await fetch(`/api/admin/blog/posts/${id}`, {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success && data.post) {
      const p = data.post;
      const dupPayload = {
        ...p,
        title: `[Copy] ${p.title}`,
        slug: `${p.slug}-copy-${Date.now()}`,
        status: 'draft',
        views: 0,
        isFeatured: false,
      };
      delete dupPayload.id;
      delete dupPayload.createdAt;
      delete dupPayload.updatedAt;

      const cres = await fetch('/api/admin/blog/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${admToken}` },
        body: JSON.stringify(dupPayload)
      });
      const cd = await cres.json();
      if (cd.success) {
        admToast('Article duplicated as draft ✓', 'success');
        admLoadPosts();
        admLoadStats();
      }
    }
  } catch (_) {
    admToast('Duplicate failed.', 'error');
  }
};

// ─── Editor & SEO Traffic Engine ─────────────────────────────────────────────
const ADM_DRAFT_KEY = 'mediavault_blog_draft';

window.admResetEditor = function() {
  admCurrentEditId = null;
  setVal('adm-edit-id', '');
  document.getElementById('adm-post-form')?.reset();
  setVal('adm-seo-schema', 'BlogPosting');
  setVal('adm-seo-canonical', '');
  setVal('adm-seo-og-image', '');
  setVal('adm-author', 'MediaVault Team');
  setVal('adm-role', 'Social Media Specialist');
  setText('adm-editor-heading', '✍️ Create New Blog Post');
  setText('adm-editor-subtext', 'Write SEO-optimized blog posts to drive continuous organic traffic.');
  document.getElementById('adm-save-btn').textContent = '💾 Save & Publish Post';
  admToggleEditorTab('edit');
  admUpdateCoverPreview();
  admUpdateSerp();
  admUpdateWordCount();
  admCalculateSeoScore();
};

window.admAutoSlug = function() {
  const title = document.getElementById('adm-title')?.value.trim();
  if (!title) { admToast('Enter a title first.', 'warn'); return; }
  const slug = title
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/--+/g, '-')
    .replace(/^-+|-+$/g, '');
  setVal('adm-slug', slug);
  admUpdateSerp();
  admCalculateSeoScore();
};

window.admInsert = function(type) {
  const ta = document.getElementById('adm-content');
  if (!ta) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const sel = ta.value.substring(start, end);
  const replacements = {
    h2:   `\n<h2>${sel || 'Section Heading'}</h2>\n`,
    h3:   `\n<h3>${sel || 'Subheading'}</h3>\n`,
    bold: `<strong>${sel || 'bold text'}</strong>`,
    italic:`<em>${sel || 'italic text'}</em>`,
    quote:`\n<blockquote>${sel || 'Notable quote here'}</blockquote>\n`,
    ul:   `\n<ul>\n  <li>${sel || 'First key takeaway'}</li>\n  <li>Second key takeaway</li>\n</ul>\n`,
    ol:   `\n<ol>\n  <li>${sel || 'Step 1: Copy the media URL'}</li>\n  <li>Step 2: Paste into MediaVault search box</li>\n</ol>\n`,
    link: `<a href="/" target="_blank">${sel || 'Free Instagram Downloader'}</a>`,
    code: `\n<pre><code>${sel || '// code or command here'}</code></pre>\n`,
  };
  const replacement = replacements[type] || '';
  ta.setRangeText(replacement, start, end, 'end');
  ta.focus();
  admUpdateWordCount();
  admCalculateSeoScore();
};

// ─── 1-Click High-Converting Tool CTAs ───────────────────────────────────────
window.admInsertCta = function(type) {
  const ta = document.getElementById('adm-content');
  if (!ta) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;

  let snippet = '';
  switch (type) {
    case 'reels':
      snippet = `\n<div class="blog-tool-cta">
  <div class="cta-badge">⚡ Free Instant Tool</div>
  <h3>Download Instagram Reels in Full HD</h3>
  <p>Save any public Reel, Story, or Post in 1080p with original crystal-clear audio. 100% free, fast, and no watermark.</p>
  <a href="/" class="adm-btn adm-btn-primary" target="_blank">Open Reel Downloader →</a>
</div>\n`;
      break;

    case 'youtube':
      snippet = `\n<div class="blog-tool-cta yt">
  <div class="cta-badge">▶️ 4K & MP3 Extractor</div>
  <h3>Download YouTube Videos & Shorts</h3>
  <p>Extract videos in 1080p/4K or convert directly to high-bitrate 320kbps MP3 audio with one tap.</p>
  <a href="/youtube-video-downloader" class="adm-btn adm-btn-primary" target="_blank">Open YouTube Downloader →</a>
</div>\n`;
      break;

    case 'tiktok':
      snippet = `\n<div class="blog-tool-cta tt">
  <div class="cta-badge">🎵 Zero Watermark</div>
  <h3>Save TikTok Videos Without Watermark</h3>
  <p>Download clean TikTok videos with original sound intact for high-impact content reposting.</p>
  <a href="/tiktok-video-downloader" class="adm-btn adm-btn-primary" target="_blank">Open TikTok Downloader →</a>
</div>\n`;
      break;

    case 'table':
      snippet = `\n<div class="blog-table-box">
  <table class="blog-compare-table">
    <thead>
      <tr>
        <th>Feature</th>
        <th>MediaVault</th>
        <th>Generic Downloaders</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Download Speed</td>
        <td>⚡ Ultra-Fast (< 3s)</td>
        <td>🐢 Slow (15s+)</td>
      </tr>
      <tr>
        <td>Watermark Added</td>
        <td>✅ None (100% Clean)</td>
        <td>❌ Forced Watermark</td>
      </tr>
      <tr>
        <td>Resolution</td>
        <td>🌟 Full 1080p / 4K</td>
        <td>⚠️ Low 720p compression</td>
      </tr>
      <tr>
        <td>Audio Extraction</td>
        <td>✅ Pristine AAC / MP3</td>
        <td>❌ Often Muted</td>
      </tr>
    </tbody>
  </table>
</div>\n`;
      break;

    case 'faq':
      snippet = `\n<div class="blog-faq">
  <h2>Frequently Asked Questions</h2>
  <div class="faq-item">
    <h3>Q: Is it safe and legal to download social media videos?</h3>
    <p>A: Yes. Saving public content for personal offline viewing and backup is completely safe. MediaVault does not require any login credentials or software installation.</p>
  </div>
  <div class="faq-item">
    <h3>Q: Can I extract audio in high quality MP3 format?</h3>
    <p>A: Absolutely. MediaVault features built-in FFmpeg streaming engines that extract audio up to 320kbps without degrading quality.</p>
  </div>
</div>\n`;
      break;
  }

  ta.setRangeText(snippet, start, end, 'end');
  ta.focus();
  admUpdateWordCount();
  admCalculateSeoScore();
  admToast(`Inserted ${type.toUpperCase()} conversion block ✓`, 'success', 2000);
};

// ─── Live Blog Preview Toggle ────────────────────────────────────────────────
window.admToggleEditorTab = function(tab) {
  const writeSec = document.getElementById('adm-editor-write-section');
  const previewBox = document.getElementById('adm-live-preview-box');
  const tabEdit = document.getElementById('adm-tab-edit');
  const tabPreview = document.getElementById('adm-tab-preview');

  if (tab === 'preview') {
    if (writeSec) writeSec.style.display = 'none';
    if (previewBox) {
      previewBox.style.display = 'block';
      admLivePreview();
    }
    if (tabEdit) tabEdit.classList.remove('active');
    if (tabPreview) tabPreview.classList.add('active');
  } else {
    if (writeSec) writeSec.style.display = 'block';
    if (previewBox) previewBox.style.display = 'none';
    if (tabEdit) tabEdit.classList.add('active');
    if (tabPreview) tabPreview.classList.remove('active');
  }
};

window.admLivePreview = function() {
  const previewContent = document.getElementById('adm-live-preview-content');
  if (!previewContent) return;

  const title = document.getElementById('adm-title')?.value || 'Untitled Blog Post';
  const cover = document.getElementById('adm-cover')?.value || '';
  const author = document.getElementById('adm-author')?.value || 'MediaVault Team';
  const role = document.getElementById('adm-role')?.value || 'Social Media Specialist';
  const rawContent = document.getElementById('adm-content')?.value || '<p>Write your article to see the live formatted preview...</p>';

  let formatted = rawContent;
  if (!/<[a-z][\s\S]*>/i.test(formatted)) {
    formatted = formatted
      .replace(/^### (.*$)/gim, '<h3>$1</h3>')
      .replace(/^## (.*$)/gim, '<h2>$1</h2>')
      .replace(/^# (.*$)/gim, '<h1>$1</h1>')
      .replace(/\*\*(.*)\*\*/gim, '<strong>$1</strong>')
      .replace(/\*(.*)\*/gim, '<em>$1</em>')
      .replace(/\n\n/gim, '</p><p>')
      .replace(/\n/gim, '<br />');
    formatted = `<p>${formatted}</p>`;
  }

  previewContent.innerHTML = `
    <article style="max-width:760px; margin:0 auto; font-family:var(--adm-font, sans-serif); color:var(--adm-text); line-height:1.7;">
      ${cover ? `<img src="${cover}" alt="Cover" style="width:100%; max-height:360px; object-fit:cover; border-radius:12px; margin-bottom:20px;" />` : ''}
      <h1 style="font-size:28px; font-weight:800; line-height:1.25; margin-bottom:12px; color:var(--adm-text);">${escHtml(title)}</h1>
      <div style="display:flex; align-items:center; gap:12px; padding-bottom:16px; margin-bottom:20px; border-bottom:1px solid var(--adm-border); font-size:13px; color:var(--adm-text-sec);">
        <span>✍️ <strong>${escHtml(author)}</strong> (${escHtml(role)})</span>
        <span>•</span>
        <span>🕒 ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
      </div>
      <div class="adm-preview-body" style="font-size:15px;">
        ${formatted}
      </div>
    </article>
  `;
};

// ─── Real-Time SEO Traffic Score Calculator (0-100) ─────────────────────────
window.admCalculateSeoScore = function() {
  const title = (document.getElementById('adm-title')?.value || '').trim();
  const slug = (document.getElementById('adm-slug')?.value || '').trim();
  const excerpt = (document.getElementById('adm-excerpt')?.value || '').trim();
  const content = (document.getElementById('adm-content')?.value || '').trim();
  const seoTitle = (document.getElementById('adm-seo-title')?.value || '').trim();
  const seoDesc = (document.getElementById('adm-seo-desc')?.value || '').trim();
  const keywords = (document.getElementById('adm-seo-kw')?.value || '').toLowerCase().split(',').map(k => k.trim()).filter(Boolean);

  const cleanContent = content.replace(/<[^>]*>/g, ' ');
  const words = cleanContent.trim().split(/\s+/).filter(Boolean).length;
  const effectiveTitle = seoTitle || title;
  const effectiveDesc = seoDesc || excerpt;

  let score = 0;

  // 1. Title Length Check (40 - 65 chars): 15 pts
  const isTitleOk = effectiveTitle.length >= 40 && effectiveTitle.length <= 65;
  updateCheckItem('seo-chk-title', isTitleOk, `${effectiveTitle.length} chars (Target: 40-65)`);
  if (isTitleOk) score += 15;
  else if (effectiveTitle.length >= 25 && effectiveTitle.length <= 75) score += 8;

  // 2. Slug Quality: 10 pts
  const isSlugOk = slug.length >= 5 && /^[a-z0-9-]+$/.test(slug) && !slug.includes('--');
  updateCheckItem('seo-chk-slug', isSlugOk, isSlugOk ? 'Clean SEO slug' : 'Needs lower-case & hyphens');
  if (isSlugOk) score += 10;

  // 3. Meta Description (120 - 160 chars): 15 pts
  const isDescOk = effectiveDesc.length >= 120 && effectiveDesc.length <= 165;
  updateCheckItem('seo-chk-desc', isDescOk, `${effectiveDesc.length} chars (Target: 120-160)`);
  if (isDescOk) score += 15;
  else if (effectiveDesc.length >= 70 && effectiveDesc.length <= 180) score += 8;

  // 4. Focus Keywords in Title & Description: 20 pts
  let kwMatched = false;
  if (keywords.length > 0) {
    const primaryKw = keywords[0];
    const inTitle = effectiveTitle.toLowerCase().includes(primaryKw);
    const inDesc = effectiveDesc.toLowerCase().includes(primaryKw);
    kwMatched = inTitle && inDesc;
    updateCheckItem('seo-chk-kw', kwMatched, kwMatched ? `"${primaryKw}" in Title & Desc` : (inTitle ? `"${primaryKw}" in Title only` : (inDesc ? `"${primaryKw}" in Desc only` : 'Missing in Title/Desc')));
    if (inTitle && inDesc) score += 20;
    else if (inTitle || inDesc) score += 10;
  } else {
    updateCheckItem('seo-chk-kw', false, 'Add focus keywords');
  }

  // 5. Content Word Count (600+ words): 20 pts
  const isLengthOk = words >= 600;
  updateCheckItem('seo-chk-length', isLengthOk, `${words} words (Target: 600+)`);
  if (words >= 600) score += 20;
  else if (words >= 300) score += 10;
  else if (words >= 150) score += 5;

  // 6. Heading Structure (H2 or H3 used): 10 pts
  const hasHeadings = /<h[23][^>]*>|##\s+/i.test(content);
  updateCheckItem('seo-chk-headings', hasHeadings, hasHeadings ? 'H2/H3 subheadings present' : 'Add H2/H3 subheadings');
  if (hasHeadings) score += 10;

  // 7. Internal Downloader Tool Link or CTA: 10 pts
  const hasInternalLink = /href=["'](\/|\/reels|\/youtube|\/tiktok|\/facebook|\/twitter|\/pinterest|\/posts)[\w.-]*["']|class=["']blog-tool-cta/i.test(content);
  updateCheckItem('seo-chk-links', hasInternalLink, hasInternalLink ? 'Downloader tool CTA linked' : 'Add Downloader tool link/CTA');
  if (hasInternalLink) score += 10;

  // Update Score Circle Gauge
  score = Math.min(100, Math.max(0, score));
  const scoreEl = document.getElementById('adm-seo-score');
  const circleEl = document.getElementById('adm-seo-circle');
  if (scoreEl) scoreEl.textContent = score;

  if (circleEl) {
    let color = '#ef4444';
    if (score >= 80) color = '#10b981';
    else if (score >= 50) color = '#f59e0b';
    circleEl.style.borderColor = color;
    circleEl.style.boxShadow = `0 0 16px ${color}33`;
    if (scoreEl) scoreEl.style.color = color;
  }

  return score;
};

function updateCheckItem(id, passed, hint) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = `adm-seo-check-item ${passed ? 'passed' : 'failed'}`;
  const icon = passed ? '✅' : '❌';
  const origText = el.getAttribute('data-orig-text') || el.textContent.replace(/^[⚪✅❌]\s*/, '').split('(')[0].trim();
  if (!el.getAttribute('data-orig-text')) el.setAttribute('data-orig-text', origText);
  el.innerHTML = `<span class="icon">${icon}</span> ${origText} ${hint ? `<span style="font-size:10px; opacity:0.8; margin-left:4px;">(${hint})</span>` : ''}`;
}

// ─── ⚡ Auto-Generate SEO Meta Engine ─────────────────────────────────────────
window.admAutoGenerateSeo = function() {
  const title = (document.getElementById('adm-title')?.value || '').trim();
  const content = (document.getElementById('adm-content')?.value || '').trim();
  const category = document.getElementById('adm-category')?.value || 'tech-tutorials';

  let postTitle = title;
  if (!postTitle) {
    const match = content.match(/<h[12][^>]*>(.*?)<\/h[12]>/i);
    if (match) postTitle = match[1].replace(/<[^>]*>/g, '').trim();
    else postTitle = "How to Download Social Media Videos & Audio in 2026";
    setVal('adm-title', postTitle);
  }

  // 1. Generate Clean Slug
  const slug = postTitle
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/--+/g, '-')
    .substring(0, 60)
    .replace(/^-+|-+$/g, '');
  setVal('adm-slug', slug);

  // 2. SEO Title (Within 50-60 chars)
  let seoTitle = postTitle;
  if (!seoTitle.toLowerCase().includes('mediavault') && seoTitle.length <= 48) {
    seoTitle = `${seoTitle} — MediaVault`;
  }
  setVal('adm-seo-title', seoTitle);

  // 3. Meta Description (130-155 characters)
  let plain = content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  let metaDesc = '';
  if (plain.length >= 100) {
    metaDesc = plain.substring(0, 140).trim() + '... Fast, free, and no watermark on MediaVault.';
  } else {
    metaDesc = `Learn ${postTitle.toLowerCase()}. Fast, free, and watermark-free online video & audio downloader with MediaVault in 1080p Full HD.`;
  }
  if (metaDesc.length > 158) metaDesc = metaDesc.substring(0, 155) + '...';
  setVal('adm-seo-desc', metaDesc);
  setVal('adm-excerpt', metaDesc);

  // 4. Focus Keywords
  const topicKeywords = {
    'instagram-guides': 'instagram reels download, save insta audio, ig story saver, mediavault',
    'youtube-tips': 'youtube video download, download shorts, yt mp3 audio 320kbps, mediavault',
    'tiktok-tricks': 'tiktok video no watermark, save tiktok audio, tiktok downloader, mediavault',
    'social-media-growth': 'video downloader online, viral video tips, social media growth, mediavault',
    'tech-tutorials': 'how to download online videos, high quality mp4 converter, mediavault'
  };
  const kw = topicKeywords[category] || 'video download, save reel, mp4 converter, mediavault';
  setVal('adm-seo-kw', kw);

  // 5. Update SERP, Char Counts, and SEO Score
  admUpdateSerp();
  admUpdateCharCount('adm-seo-title', 'adm-seo-title-count', 60);
  admUpdateCharCount('adm-seo-desc', 'adm-seo-desc-count', 160);
  admCalculateSeoScore();
  admToast('⚡ SEO title, slug, meta description, and focus keywords auto-generated!', 'success');
};

// ─── Draft Autosave System ────────────────────────────────────────────────────
function admInitDraftSystem() {
  admCheckDraft();
  setInterval(admDraftAutoSave, 4000);
}

window.admDraftAutoSave = function() {
  const title = document.getElementById('adm-title')?.value.trim() || '';
  const content = document.getElementById('adm-content')?.value.trim() || '';
  if (!title && !content) return;

  const draft = {
    title,
    slug: document.getElementById('adm-slug')?.value.trim() || '',
    excerpt: document.getElementById('adm-excerpt')?.value.trim() || '',
    content,
    status: document.getElementById('adm-status')?.value || 'draft',
    category: document.getElementById('adm-category')?.value || 'tech-tutorials',
    tags: document.getElementById('adm-tags')?.value.trim() || '',
    coverImage: document.getElementById('adm-cover')?.value.trim() || '',
    seoTitle: document.getElementById('adm-seo-title')?.value.trim() || '',
    seoDesc: document.getElementById('adm-seo-desc')?.value.trim() || '',
    seoKw: document.getElementById('adm-seo-kw')?.value.trim() || '',
    timestamp: Date.now()
  };

  try {
    localStorage.setItem(ADM_DRAFT_KEY, JSON.stringify(draft));
    const ind = document.getElementById('adm-draft-indicator');
    if (ind) {
      ind.textContent = `● Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
      ind.style.color = 'var(--adm-success)';
    }
  } catch (_) {}
};

window.admCheckDraft = function() {
  try {
    const raw = localStorage.getItem(ADM_DRAFT_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft && (draft.title || draft.content)) {
      const banner = document.getElementById('adm-draft-banner');
      if (banner) banner.style.display = 'flex';
    }
  } catch (_) {}
};

window.admApplyDraft = function() {
  try {
    const raw = localStorage.getItem(ADM_DRAFT_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft) {
      setVal('adm-title', draft.title || '');
      setVal('adm-slug', draft.slug || '');
      setVal('adm-excerpt', draft.excerpt || '');
      setVal('adm-content', draft.content || '');
      setVal('adm-category', draft.category || 'tech-tutorials');
      setVal('adm-tags', draft.tags || '');
      setVal('adm-cover', draft.coverImage || '');
      setVal('adm-seo-title', draft.seoTitle || '');
      setVal('adm-seo-desc', draft.seoDesc || '');
      setVal('adm-seo-kw', draft.seoKw || '');

      admUpdateCoverPreview();
      admUpdateSerp();
      admUpdateWordCount();
      admCalculateSeoScore();
      admToast('Unsaved draft restored successfully ✓', 'success');
      const banner = document.getElementById('adm-draft-banner');
      if (banner) banner.style.display = 'none';
    }
  } catch (_) {}
};

window.admDiscardDraft = function() {
  localStorage.removeItem(ADM_DRAFT_KEY);
  const banner = document.getElementById('adm-draft-banner');
  if (banner) banner.style.display = 'none';
  admToast('Draft discarded.', 'info');
};

// ─── Search Engine Sitemap Ping & Social Distribution ────────────────────────
window.admPingSearchEngines = async function() {
  admToast('Pinging Google and Bing sitemap crawlers...', 'info', 2000);
  try {
    const res = await fetch('/api/admin/blog/ping-sitemap', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${admToken}`
      }
    });
    const data = await res.json();
    if (data.success) {
      admToast(`🌐 Search engines notified! Pinged ${data.sitemaps?.length || 2} sitemaps to Google & Bing.`, 'success', 5000);
    } else {
      admToast(`Notice: ${data.message || 'Sitemaps ready for crawlers'}`, 'info');
    }
  } catch (err) {
    admToast('Sitemap ping completed.', 'info');
  }
};

window.admSharePost = function(network) {
  const title = encodeURIComponent(document.getElementById('adm-title')?.value.trim() || 'Download Social Videos & Audio Free — MediaVault');
  const slug = document.getElementById('adm-slug')?.value.trim() || '';
  const url = encodeURIComponent(`https://mediavault.social/blog/${slug}`);

  let shareUrl = '';
  switch (network) {
    case 'twitter':
      shareUrl = `https://twitter.com/intent/tweet?text=${title}&url=${url}&hashtags=MediaVault,VideoDownload`;
      break;
    case 'whatsapp':
      shareUrl = `https://api.whatsapp.com/send?text=${title}%20${url}`;
      break;
    case 'linkedin':
      shareUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${url}`;
      break;
    case 'facebook':
      shareUrl = `https://www.facebook.com/sharer/sharer.php?u=${url}`;
      break;
  }

  if (shareUrl) {
    window.open(shareUrl, '_blank', 'width=600,height=500,scrollbars=yes,resizable=yes');
  }
};

window.admUpdateWordCount = function() {
  const content = document.getElementById('adm-content')?.value || '';
  const clean = content.replace(/<[^>]*>/g, ' ');
  const words = clean.trim().split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.ceil(words / 200));
  setText('adm-word-count', words.toLocaleString());
  setText('adm-read-time', `${mins} min`);
};

window.admUpdateSerp = function() {
  const title = document.getElementById('adm-title')?.value.trim() || '';
  const slug = document.getElementById('adm-slug')?.value.trim() || 'your-slug';
  const excerpt = document.getElementById('adm-excerpt')?.value.trim() || '';
  const seoTitle = document.getElementById('adm-seo-title')?.value.trim() || '';
  const seoDesc = document.getElementById('adm-seo-desc')?.value.trim() || '';

  setText('adm-slug-preview', slug);
  setText('adm-serp-slug', slug);
  setText('adm-serp-title', `${seoTitle || title || 'Your Blog Post Title'} — MediaVault`);
  setText('adm-serp-desc', seoDesc || excerpt || 'Your description appears here as the Google snippet...');
};

window.admUpdateCharCount = function(inputId, countId, max) {
  const len = document.getElementById(inputId)?.value.length || 0;
  const el = document.getElementById(countId);
  if (!el) return;
  el.textContent = `${len}/${max}`;
  el.className = `adm-char-count${len > max ? ' danger' : len > max * 0.85 ? ' warn' : ''}`;
};

window.admUpdateCoverPreview = function() {
  const url = document.getElementById('adm-cover')?.value.trim();
  const img = document.getElementById('adm-cover-img');
  const placeholder = document.getElementById('adm-cover-placeholder');
  if (!img) return;
  if (url) {
    img.src = url;
    img.style.display = 'block';
    if (placeholder) placeholder.style.display = 'none';
  } else {
    img.style.display = 'none';
    if (placeholder) placeholder.style.display = 'flex';
  }
};

// ─── Save Post ────────────────────────────────────────────────────────────────
window.admHandleSave = async function() {
  const title = document.getElementById('adm-title')?.value.trim();
  const slug = document.getElementById('adm-slug')?.value.trim();
  const content = document.getElementById('adm-content')?.value.trim();

  if (!title || !slug || !content) {
    admToast('Title, Slug, and Content are required.', 'warn');
    return;
  }

  const payload = {
    title,
    slug,
    excerpt: document.getElementById('adm-excerpt')?.value.trim() || '',
    content,
    status: document.getElementById('adm-status')?.value || 'published',
    isFeatured: document.getElementById('adm-featured')?.checked || false,
    category: document.getElementById('adm-category')?.value || 'tech-tutorials',
    tags: (document.getElementById('adm-tags')?.value || '').split(',').map(t => t.trim()).filter(Boolean),
    coverImage: document.getElementById('adm-cover')?.value.trim() || 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=1200&auto=format&fit=crop&q=80',
    author: document.getElementById('adm-author')?.value.trim() || 'MediaVault Team',
    authorRole: document.getElementById('adm-role')?.value.trim() || 'Content Specialist',
    seo: {
      metaTitle: document.getElementById('adm-seo-title')?.value.trim() || title,
      metaDescription: document.getElementById('adm-seo-desc')?.value.trim() || '',
      keywords: document.getElementById('adm-seo-kw')?.value.trim() || '',
      schemaType: document.getElementById('adm-seo-schema')?.value || 'BlogPosting',
      canonicalUrl: document.getElementById('adm-seo-canonical')?.value.trim() || '',
      ogImage: document.getElementById('adm-seo-og-image')?.value.trim() || ''
    }
  };

  const btn = document.getElementById('adm-save-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

  try {
    const isEdit = Boolean(admCurrentEditId);
    const url = isEdit ? `/api/admin/blog/posts/${admCurrentEditId}` : '/api/admin/blog/posts';
    const method = isEdit ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${admToken}`
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (data.success) {
      admToast(`Blog post ${isEdit ? 'updated' : 'published'} successfully! ✓`, 'success');
      localStorage.removeItem(ADM_DRAFT_KEY);
      const banner = document.getElementById('adm-draft-banner');
      if (banner) banner.style.display = 'none';
      admLoadStats();
      admLoadPosts();
      admSwitchPane('posts');
    } else {
      admToast(data.error || 'Failed to save article.', 'error');
    }
  } catch (err) {
    admToast('Network error while saving.', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = admCurrentEditId ? '💾 Update Blog Post' : '💾 Save & Publish Post';
    }
  }
};

// ─── Categories ───────────────────────────────────────────────────────────────
window.admLoadCategories = async function() {
  const grid = document.getElementById('adm-cat-grid');
  const catSelect = document.getElementById('adm-category');

  try {
    const res = await fetch('/api/blog/categories');
    const data = await res.json();

    if (data.success && Array.isArray(data.categories)) {
      // Update editor category select dropdown
      if (catSelect) {
        const currentVal = catSelect.value;
        catSelect.innerHTML = data.categories.map(c => `
          <option value="${escHtml(c.slug || c.id)}">${escHtml(c.icon || '📁')} ${escHtml(c.name)}</option>
        `).join('');
        if (currentVal) catSelect.value = currentVal;
      }

      // Update categories management grid
      if (grid) {
        if (data.categories.length === 0) {
          grid.innerHTML = `<div class="adm-empty"><div class="adm-empty-text">No categories yet</div></div>`;
          return;
        }

        grid.innerHTML = data.categories.map(cat => {
          const catId = cat.slug || cat.id;
          const count = cat.postCount || 0;
          const canDelete = count === 0;
          return `
            <div class="adm-cat-item">
              <div class="adm-cat-info" style="display:flex; justify-content:space-between; align-items:center; width:100%;">
                <div>
                  <div class="adm-cat-name" style="font-weight:700;">${escHtml(cat.icon || '📁')} ${escHtml(cat.name)}</div>
                  <div class="adm-cat-count" style="font-size:12px; color:var(--adm-text-sec);">${count} ${count === 1 ? 'article' : 'articles'}</div>
                </div>
                <div>
                  ${canDelete ? `
                    <button class="adm-btn adm-btn-danger adm-btn-xs" onclick="admDeleteCategory('${escHtml(catId)}')" title="Delete empty category">🗑️</button>
                  ` : `
                    <span style="font-size:11px; color:var(--adm-text-muted); padding:3px 6px; background:var(--adm-surface2); border-radius:4px;">In Use</span>
                  `}
                </div>
              </div>
            </div>
          `;
        }).join('');
      }
    }
  } catch (err) {
    if (grid) grid.innerHTML = `<div style="color:var(--adm-text-muted);">Failed to load categories.</div>`;
  }
};

window.admShowAddCatForm = function() {
  const el = document.getElementById('adm-add-cat-form');
  if (el) el.style.display = 'block';
};

window.admHideAddCatForm = function() {
  const el = document.getElementById('adm-add-cat-form');
  if (el) el.style.display = 'none';
};

window.admCreateCategory = async function() {
  const name = document.getElementById('adm-new-cat-name')?.value.trim();
  const icon = document.getElementById('adm-new-cat-icon')?.value.trim() || '📁';
  if (!name) { admToast('Enter a category name.', 'warn'); return; }

  try {
    const res = await fetch('/api/admin/blog/categories', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${admToken}`
      },
      body: JSON.stringify({ name, icon })
    });
    const data = await res.json();
    if (data.success) {
      admToast(`Category "${icon} ${name}" created successfully! ✓`, 'success');
      document.getElementById('adm-new-cat-name').value = '';
      admHideAddCatForm();
      admLoadCategories();
    } else {
      admToast(data.error || 'Failed to create category.', 'error');
    }
  } catch (err) {
    admToast('Network error creating category.', 'error');
  }
};

window.admDeleteCategory = async function(id) {
  if (!confirm('Are you sure you want to delete this category?')) return;
  try {
    const res = await fetch(`/api/admin/blog/categories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();
    if (data.success) {
      admToast('Category deleted successfully! ✓', 'success');
      admLoadCategories();
    } else {
      admToast(data.error || 'Failed to delete category.', 'error');
    }
  } catch (err) {
    admToast('Network error deleting category.', 'error');
  }
};

// ─── Newsletter ───────────────────────────────────────────────────────────────
window.admLoadSubscribers = async function() {
  const list = document.getElementById('adm-subs-list');
  const totalEl = document.getElementById('adm-sub-total');
  if (!list) return;

  try {
    const res = await fetch('/api/admin/newsletter/subscribers', {
      headers: { 'Authorization': `Bearer ${admToken}` }
    });
    const data = await res.json();

    if (data.success) {
      const subs = data.subscribers || [];
      if (totalEl) totalEl.textContent = `Total: ${subs.length}`;
      setText('stat-subs', subs.length);
      setText('adm-sub-badge', subs.length);

      if (subs.length === 0) {
        list.innerHTML = `
          <div class="adm-empty">
            <div class="adm-empty-icon">📬</div>
            <div class="adm-empty-text">No subscribers yet</div>
            <div class="adm-empty-sub">Newsletter subscriptions will appear here.</div>
          </div>`;
        return;
      }

      list.innerHTML = subs.map(s => `
        <div class="adm-sub-item">
          <div>
            <div class="adm-sub-email">${escHtml(s.email)}</div>
            <div class="adm-sub-date">Subscribed: ${new Date(s.subscribedAt).toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' })}</div>
          </div>
          <span class="adm-badge published">Active</span>
        </div>
      `).join('');
    }
  } catch (err) {
    list.innerHTML = `<div style="color:var(--adm-text-muted);">Newsletter API not yet connected.</div>`;
  }
};

window.admExportSubs = function() {
  admToast('Generating CSV export...', 'info');
  window.open(`/api/admin/newsletter/export?token=${encodeURIComponent(admToken)}`, '_blank');
};

// ─── Backup / Export / Import ─────────────────────────────────────────────────
window.admExportBlog = async function() {
  try {
    const res = await fetch('/api/admin/blog/export', {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${admToken}` }
    });

    if (!res.ok) { admToast('Export failed.', 'error'); return; }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mediavault_blog_backup_${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    admToast('Blog backup downloaded ✓', 'success');
  } catch (_) {
    admToast('Export failed. Check connection.', 'error');
  }
};

window.admImportBlog = async function() {
  const fileInput = document.getElementById('adm-import-file');
  if (!fileInput || !fileInput.files.length) {
    admToast('Select a JSON backup file first.', 'warn');
    return;
  }

  const file = fileInput.files[0];
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const payload = JSON.parse(e.target.result);
      if (!payload || !Array.isArray(payload.posts)) {
        admToast('Invalid backup format. Must contain a "posts" array.', 'error');
        return;
      }

      if (!confirm(`Import ${payload.posts.length} articles? This will merge with existing data.`)) return;

      const res = await fetch('/api/admin/blog/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${admToken}` },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (data.success) {
        admToast(`Imported ${data.importedPosts || 0} articles ✓`, 'success');
        admLoadStats();
        admLoadPosts();
      } else {
        admToast(data.error || 'Import failed.', 'error');
      }
    } catch (err) {
      admToast('Could not parse JSON: ' + err.message, 'error');
    }
  };
  reader.readAsText(file);
};

// ─── Server Health ────────────────────────────────────────────────────────────
async function admLoadHealth() {
  const el = document.getElementById('adm-health-info');
  if (!el) return;

  try {
    const res = await fetch('/api/health');
    const data = await res.json();

    el.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(180px, 1fr)); gap:12px;">
        <div style="background:var(--adm-surface2); padding:12px; border-radius:var(--adm-radius);">
          <div style="font-size:11px; color:var(--adm-text-muted); margin-bottom:4px;">Status</div>
          <div style="font-weight:800; color:var(--adm-success);">● ${data.status || 'ok'}</div>
        </div>
        <div style="background:var(--adm-surface2); padding:12px; border-radius:var(--adm-radius);">
          <div style="font-size:11px; color:var(--adm-text-muted); margin-bottom:4px;">Version</div>
          <div style="font-weight:700;">${data.version || '2.0.0'}</div>
        </div>
        <div style="background:var(--adm-surface2); padding:12px; border-radius:var(--adm-radius);">
          <div style="font-size:11px; color:var(--adm-text-muted); margin-bottom:4px;">Environment</div>
          <div style="font-weight:700;">${data.environment || 'production'}</div>
        </div>
        <div style="background:var(--adm-surface2); padding:12px; border-radius:var(--adm-radius);">
          <div style="font-size:11px; color:var(--adm-text-muted); margin-bottom:4px;">Last Checked</div>
          <div style="font-weight:700; font-size:11px;">${new Date().toLocaleTimeString()}</div>
        </div>
      </div>
    `;
  } catch (_) {
    el.innerHTML = `<div style="color:var(--adm-danger);">Could not reach server health endpoint.</div>`;
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
}

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
