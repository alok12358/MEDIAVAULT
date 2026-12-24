/* ═══════════════════════════════════════════════════════════════
   home.js — Landing page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('main-search-input');
  const quickInput  = document.getElementById('quick-reel-input');
  if (!searchInput && !quickInput) return; // Exit if not on home page

  const tabs        = document.querySelectorAll('.hero-tab, .tab-btn');
  const searchBtn   = document.getElementById('main-search-btn');
  const searchLabel = searchBtn?.querySelector('span');
  const gatherLink  = document.querySelector('.profile-gather-link');
  const recentWrap  = document.getElementById('recent-searches');
  const quickBtn    = document.getElementById('quick-reel-btn');
  const quickResult = document.getElementById('quick-result');
  const quickContent= document.getElementById('quick-result-content');

  let searchMode = 'reel';

  // ─── Tab Switching ──────────────────────────────────────────
  const placeholders = {
    reel:      'Paste Instagram Reel URL...',
    reels:     'Paste Instagram Reel URL...',
    youtube:   'Paste YouTube video or Shorts URL...',
    facebook:  'Paste Facebook video or Reel URL...',
    tiktok:    'Paste TikTok video URL (no watermark)...',
    twitter:   'Paste Twitter or X video URL...',
    pinterest: 'Paste Pinterest pin or video URL...',
    profile:   'Enter an Instagram username or profile link',
  };

  function switchTab(mode) {
    const norm = (mode === 'reels' || mode === 'reel') ? 'reel' : mode;
    tabs.forEach(t => {
      const tMode = (t.dataset.mode === 'reels' || t.dataset.mode === 'reel') ? 'reel' : t.dataset.mode;
      const isTarget = (tMode === norm);
      t.classList.toggle('active', isTarget);
      t.setAttribute('aria-selected', String(isTarget));
    });
    searchMode = norm;
    if (searchLabel) searchLabel.textContent = norm === 'profile' ? 'View Profile' : 'Download';
    if (searchInput) {
      searchInput.placeholder = placeholders[searchMode] || 'Paste media URL...';
    }
  }

  tabs.forEach(tab => {
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      switchTab(tab.dataset.mode);
      if (searchInput) searchInput.focus();
    });
  });

  // ─── Smart URL Auto-Detection ───────────────────────────────
  function cleanInput(value) {
    return value.replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '').trim();
  }

  function detectPlatform(val) {
    const input = cleanInput(val);
    const v = input.toLowerCase();
    const username = instagramProfileUsername(input);
    if (gatherLink) {
      gatherLink.href = '/profile.html?mode=gather' + (username ? '&u=' + encodeURIComponent(username) : '');
    }
    if (!v) return;
    if (v.startsWith('@') || (username && v.includes('/'))) {
      switchTab('profile');
    } else if (v.includes('youtube.com') || v.includes('youtu.be')) {
      switchTab('youtube');
    } else if (v.includes('tiktok.com')) {
      switchTab('tiktok');
    } else if (v.includes('twitter.com') || v.includes('x.com')) {
      switchTab('twitter');
    } else if (v.includes('pinterest.com') || v.includes('pin.it')) {
      switchTab('pinterest');
    } else if (v.includes('facebook.com') || v.includes('fb.watch') || v.includes('fb.com')) {
      switchTab('facebook');
    } else if (v.includes('instagram.com/')) {
      switchTab('reel');
    }
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => detectPlatform(e.target.value));
    searchInput.addEventListener('paste', () => setTimeout(() => detectPlatform(searchInput.value), 25));
  }

  // ─── Recent Searches ────────────────────────────────────────
  function renderRecentSearches() {
    if (!recentWrap) return;
    const searches = RecentSearches.get();
    recentWrap.innerHTML = '';
    if (searches.length === 0) return;

    const label = document.createElement('span');
    label.style.cssText = 'font-size:11px;color:var(--text-muted);align-self:center;margin-right:4px';
    label.textContent = 'Recent:';
    recentWrap.appendChild(label);

    searches.forEach(s => {
      const chip = document.createElement('button');
      chip.className = 'recent-chip';
      chip.innerHTML = `<span>@${s}</span><span class="chip-remove" data-username="${s}" title="Remove">✕</span>`;
      chip.addEventListener('click', (e) => {
        if (e.target.classList.contains('chip-remove')) {
          RecentSearches.remove(s);
          renderRecentSearches();
          return;
        }
        searchInput.value = s;
        switchTab('profile');
        doSearch();
      });
      recentWrap.appendChild(chip);
    });
  }

  // ─── Main Search ─────────────────────────────────────────────
  function doSearch() {
    const rawVal = searchInput ? cleanInput(searchInput.value) : '';
    if (!rawVal) { if (searchInput) searchInput.focus(); return; }

    const val = rawVal.replace(/^@/, '');
    const lower = val.toLowerCase();

    // Resolve profile links before generic media URLs, including /peter/ and /reel_fan/.
    const username = instagramProfileUsername(rawVal);
    if (username && (searchMode === 'profile' || rawVal.startsWith('@') || rawVal.includes('/'))) {
      RecentSearches.add(username);
      window.location.href = `/profile.html?u=${encodeURIComponent(username)}`;
      return;
    }

    // Universal smart routing if user pastes a URL regardless of active tab
    if (/youtube\.com|youtu\.be/.test(lower)) {
      window.location.href = `/youtube-video-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/tiktok\.com/.test(lower)) {
      window.location.href = `/tiktok-video-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/facebook\.com|fb\.watch|fb\.com/.test(lower)) {
      window.location.href = `/facebook-video-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/twitter\.com|x\.com/.test(lower)) {
      window.location.href = `/twitter-video-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/pinterest\.com|pin\.it/.test(lower)) {
      window.location.href = `/pinterest-video-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/instagram\.com\//.test(lower)) {
      window.location.href = `/instagram-reels-downloader?url=${encodeURIComponent(val)}`;
      return;
    }
    if (/^https?:\/\//.test(lower)) {
      // General media URL -> Reels / Direct extractor
      window.location.href = `/instagram-reels-downloader?url=${encodeURIComponent(val)}`;
      return;
    }

    // Otherwise handle by selected mode (e.g. username lookup or tab choice)
    if (searchMode === 'profile') {
      showToast('Enter a valid Instagram username or profile link.', 'warning');
      searchInput.focus();
    } else if (searchMode === 'reel') {
      window.location.href = `/instagram-reels-downloader?url=${encodeURIComponent(val)}`;
    } else if (searchMode === 'youtube') {
      window.location.href = `/youtube-video-downloader?url=${encodeURIComponent(val)}`;
    } else if (searchMode === 'facebook') {
      window.location.href = `/facebook-video-downloader?url=${encodeURIComponent(val)}`;
    } else if (searchMode === 'tiktok') {
      window.location.href = `/tiktok-video-downloader?url=${encodeURIComponent(val)}`;
    } else if (searchMode === 'twitter') {
      window.location.href = `/twitter-video-downloader?url=${encodeURIComponent(val)}`;
    } else if (searchMode === 'pinterest') {
      window.location.href = `/pinterest-video-downloader?url=${encodeURIComponent(val)}`;
    } else {
      window.location.href = `/instagram-reels-downloader?url=${encodeURIComponent(val)}`;
    }
  }

  if (searchBtn) searchBtn.addEventListener('click', doSearch);
  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doSearch();
    });
  }

  // ─── Quick Reel Downloader (Safely Guarded) ──────────────────
  if (quickBtn && quickInput) {
    quickBtn.addEventListener('click', async () => {
      const url = quickInput.value.trim();
      if (!url || !url.includes('instagram.com')) {
        if (typeof showToast === 'function') showToast('Please paste a valid Instagram Reel URL', 'error');
        return;
      }

      quickBtn.classList.add('loading');
      quickBtn.disabled = true;

      try {
        const data = await API.getReelByUrl(url);
        const reel = data.reel;

        if (quickContent) {
          quickContent.innerHTML = `
            <div style="position:relative; background:#000; border-radius:var(--radius-md) var(--radius-md) 0 0; overflow:hidden; aspect-ratio:9/16; max-height:300px">
              <img src="${reel.thumbnailUrl || ''}" alt="Reel thumbnail"
                style="width:100%;height:100%;object-fit:cover; opacity:0.8"
                onerror="this.style.display='none'"
              />
              <div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,0.8),transparent);display:flex;align-items:flex-end;padding:12px">
                <div>
                  <div style="font-size:12px;font-weight:600;color:white">@${reel.username || 'unknown'}</div>
                  <div style="font-size:11px;color:rgba(255,255,255,0.7)">${reel.duration ? formatDuration(reel.duration) : ''}</div>
                </div>
              </div>
              <div style="position:absolute;top:8px;right:8px" class="media-card-badge">🎬 Reel</div>
            </div>
            <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm w-full" id="quick-dl-btn" style="flex:1" onclick="
                DownloadManager.download('${reel.videoUrl}', 'mediavault_reel_${reel.id}', {type:'reel',username:'${reel.username}'})
              ">⬇️ Download HD</button>
              <a href="/instagram-reels-downloader?url=${encodeURIComponent(url)}" class="btn btn-secondary btn-sm" style="flex:1">Full View</a>
            </div>
          `;
        }
        if (quickResult) quickResult.classList.remove('hidden');

      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      } finally {
        quickBtn.classList.remove('loading');
        quickBtn.disabled = false;
      }
    });

    quickInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') quickBtn.click(); });
  }

  // ─── FAQ Accordion Interactions ──────────────────────────────
  document.querySelectorAll('.faq-accordion-header').forEach(header => {
    header.addEventListener('click', () => {
      const item = header.closest('.faq-accordion-item');
      if (!item) return;
      const isOpen = item.classList.contains('open');

      // Close all other items for clean single-focus accordion UX
      document.querySelectorAll('.faq-accordion-item').forEach(other => {
        if (other !== item) {
          other.classList.remove('open');
          const btn = other.querySelector('.faq-accordion-header');
          if (btn) btn.setAttribute('aria-expanded', 'false');
        }
      });

      item.classList.toggle('open', !isOpen);
      header.setAttribute('aria-expanded', String(!isOpen));
    });
  });

  // ─── Particles ───────────────────────────────────────────────
  function createParticles() {
    const container = document.getElementById('particles');
    if (!container) return;
    for (let i = 0; i < 12; i++) {
      const p = document.createElement('div');
      p.className = 'particle';
      const size = Math.random() * 6 + 3;
      p.style.cssText = `
        width:${size}px; height:${size}px;
        left:${Math.random() * 100}%;
        top:${Math.random() * 100}%;
        animation-delay:${Math.random() * 4}s;
        animation-duration:${3 + Math.random() * 4}s;
        opacity:${0.05 + Math.random() * 0.1};
        background:${Math.random() > 0.5 ? 'var(--accent-purple)' : 'var(--accent-pink)'};
      `;
      container.appendChild(p);
    }
  }

  // ─── Init ────────────────────────────────────────────────────
  createParticles();
  renderRecentSearches();
  if (searchInput) searchInput.focus();

  // Animate feature cards on scroll
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.style.opacity = '1';
        entry.target.style.transform = 'translateY(0)';
      }
    });
  }, { threshold: 0.1 });

  document.querySelectorAll('.feature-card, .step-card').forEach(card => {
    card.style.opacity = '0';
    card.style.transform = 'translateY(20px)';
    card.style.transition = 'opacity 0.5s ease, transform 0.5s ease';
    observer.observe(card);
  });
});
