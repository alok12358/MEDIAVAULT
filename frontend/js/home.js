/* ═══════════════════════════════════════════════════════════════
   home.js — Landing page logic
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('main-search-input');
  if (!searchInput) return; // Exit if not on home page

  const searchBtn   = document.getElementById('main-search-btn');
  const searchLabel = searchBtn?.querySelector('span');
  const gatherLink  = document.querySelector('.profile-gather-link');
  const recentWrap  = document.getElementById('recent-searches');

  let searchMode = 'reel';

  const filter = document.getElementById('tool-filter');
  filter?.addEventListener('input', () => {
    const words = filter.value.trim().toLowerCase().split(/\s+/);
    let count = 0;
    for (const group of document.querySelectorAll('.directory-group')) {
      let found = false;
      for (const link of group.querySelectorAll('a')) {
        const text = [group.querySelector('h3').textContent, link.textContent, link.pathname].join(' ').toLowerCase();
        link.hidden = !words.every(word => text.includes(word));
        if (!link.hidden) { found = true; count++; }
      }
      group.hidden = !found;
    }
    document.getElementById('tool-empty').hidden = count !== 0;
  });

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
    searchMode = norm;
    if (searchLabel) searchLabel.textContent = norm === 'profile' ? 'View Profile' : 'Download';
    if (searchInput) {
      searchInput.placeholder = placeholders[searchMode] || 'Paste media URL...';
    }
  }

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
    if (!v) {
      searchMode = 'reel';
      searchInput.placeholder = 'Paste a link or @username';
      if (searchLabel) searchLabel.textContent = 'Download';
      return;
    }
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
    if (username) {
      RecentSearches.add(username);
      window.location.href = `/profile.html?u=${encodeURIComponent(username)}`;
      return;
    }

    const story = instagramStoryTarget(rawVal);
    const route = /youtube\.com\/shorts\//.test(lower) ? 'youtube-shorts-downloader'
      : /instagram\.com\/p\//.test(lower) ? 'instagram-video-downloader'
      : /facebook\.com\/stories\//.test(lower) ? 'facebook-story-downloader' : null;
    if (/^(?:https?:\/\/)?(?:(?:www|m)\.)?instagram\.com\/stories\/highlights(?:\/|$)/.test(lower)) {
      window.location.href = '/instagram-highlights-downloader';
      return;
    }
    if (story) {
      window.location.href = '/instagram-story-downloader?u=' + encodeURIComponent(story.username) + (story.id ? '&id=' + story.id : '');
      return;
    }
    if (route) {
      window.location.href = '/' + route + '?url=' + encodeURIComponent(val);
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

  renderRecentSearches();
});
