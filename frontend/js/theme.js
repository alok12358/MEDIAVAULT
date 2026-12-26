/* ═══════════════════════════════════════════════════════════════
   MediaVault — theme.js
   Dark/Light Mode & Universal Mobile Navigation Manager
   ═══════════════════════════════════════════════════════════════ */

(function () {
  const THEME_KEY = 'mv_theme';
  const ICON_DARK  = '🌙';
  const ICON_LIGHT = '☀️';

  function getTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) return saved;
    return 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);

    // Update all theme toggle buttons
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.setAttribute('title', theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
      btn.setAttribute('aria-label', btn.getAttribute('title'));
      const icon = btn.querySelector('use');
      if (icon) icon.setAttribute('href', '/assets/vault/icons.svg#' + (theme === 'dark' ? 'sun' : 'moon'));
      else btn.textContent = theme === 'dark' ? ICON_DARK : ICON_LIGHT;
    });

    // Update meta theme-color for mobile browser header
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.name = 'theme-color';
      document.head.appendChild(metaThemeColor);
    }
    metaThemeColor.content = theme === 'dark' ? '#102723' : '#f6f8f7';
  }

  function toggleTheme() {
    const current = getTheme();
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  // ─── Universal Mobile Hamburger & Drawer Handler ──────────────
  function initMobileNav() {
    let hamburger = document.getElementById('nav-hamburger') || document.querySelector('.nav-hamburger');
    let mobileMenu = document.getElementById('nav-mobile-menu') || document.querySelector('.nav-mobile-menu');

    function ensureElements() {
      if (!hamburger) hamburger = document.getElementById('nav-hamburger') || document.querySelector('.nav-hamburger');
      if (!mobileMenu) mobileMenu = document.getElementById('nav-mobile-menu') || document.querySelector('.nav-mobile-menu');

      // Move drawer to document.body so navbar's backdrop-filter cannot trap it
      if (mobileMenu && mobileMenu.parentElement !== document.body) {
        document.body.appendChild(mobileMenu);
      }

      // Ensure backdrop exists on document.body
      let backdrop = document.getElementById('nav-backdrop') || document.querySelector('.nav-backdrop');
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'nav-backdrop';
        backdrop.className = 'nav-backdrop';
        document.body.appendChild(backdrop);
      } else if (backdrop.parentElement !== document.body) {
        document.body.appendChild(backdrop);
      }

      return { hamburger, mobileMenu, backdrop };
    }

    const initial = ensureElements();
    const side = document.querySelector('.mv-side');
    if (side) {
      const close = side.querySelector('.mv-close');
      close.onclick = () => toggleMenu(true);
      const mobile = matchMedia('(max-width:960px)');
      mobile.addEventListener('change', () => toggleMenu(true));
      const page = document.body.dataset.vault;
      const active = page === 'index' ? '/' :
        page === 'profile' ? '/profile.html' + (location.search.includes('mode=gather') ? '?mode=gather' : '') :
        page.startsWith('youtube-') && !/^youtube-(video|shorts)-/.test(page) ? '/youtube-tools' :
        page.startsWith('blog') ? '/blog' :
        page.startsWith('youtube-') ? '/youtube-video-downloader' :
        page === 'support' ? '/support.html' : location.pathname;
      const links = [...side.querySelectorAll('nav a, .mv-side-foot a')];
      const match = links.find(link => link.getAttribute('href') === active)
        || links.find(link => link.pathname.startsWith('/' + page.split('-')[0] + '-'));
      match?.setAttribute('aria-current', 'page');
      side.addEventListener('keydown', event => {
        if (event.key !== 'Tab' || !side.classList.contains('open')) return;
        const first = side.querySelector('a'), last = links.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      });
    }
    if (initial.backdrop) {
      initial.backdrop.onclick = function(e) {
        if (e) { try { e.preventDefault(); e.stopPropagation(); } catch (_) {} }
        window.closeMobileMenu();
      };
    }

    function toggleMenu(forceClose = false) {
      const { hamburger: h, mobileMenu: m, backdrop: b } = ensureElements();
      if (!m) return;
      const isOpen = forceClose ? false : !m.classList.contains('open');
      
      m.classList.toggle('open', isOpen);
      if (b) b.classList.toggle('open', isOpen);
      if (h) {
        h.classList.toggle('open', isOpen);
        h.setAttribute('aria-expanded', String(isOpen));
      }
      document.body.style.overflow = isOpen ? 'hidden' : '';
      if (isOpen) m.querySelector('.mv-close')?.focus();
      else if (h?.offsetWidth) h.focus();
    }

    let lastToggleTime = 0;
    window.toggleMobileMenu = function(e) {
      const now = Date.now();
      if (now - lastToggleTime < 350) return; // Prevent rapid double-firing on touch screens
      lastToggleTime = now;
      if (e) {
        try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
      }
      toggleMenu();
    };

    window.closeMobileMenu = function(e) {
      if (e) {
        try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
      }
      toggleMenu(true);
    };

    // Direct binding guarantees mobile execution
    if (initial.hamburger) {
      initial.hamburger.onclick = window.toggleMobileMenu;
    }

    // Close when clicking any nav link inside drawer
    if (initial.mobileMenu) {
      initial.mobileMenu.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => { if (mobileMenu.classList.contains('open')) toggleMenu(true); });
      });
    }

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mobileMenu && mobileMenu.classList.contains('open')) {
        toggleMenu(true);
      }
    });
  }

  // ─── Online / Offline Watcher ────────────────────────────────
  function initNetworkWatcher() {
    window.addEventListener('offline', () => {
      if (typeof window.showToast === 'function') {
        window.showToast('⚠️ No internet connection. Please check your network.', 'warning', 6000);
      }
    });

    window.addEventListener('online', () => {
      if (typeof window.showToast === 'function') {
        window.showToast('✅ Back online!', 'success', 3000);
      }
    });
  }

  // ─── Universal 1-Tap Clipboard Paste ──────────────────────────
  function initUniversalPaste() {
    document.addEventListener('click', async (e) => {
      const pasteBtn = e.target.closest('.btn-paste, [data-action="paste"], #paste-btn');
      if (!pasteBtn || pasteBtn.closest('.fb-card')) return;
      e.preventDefault();

      try {
        const text = await navigator.clipboard.readText();
        if (!text || !text.trim()) {
          if (typeof window.showToast === 'function') window.showToast('Clipboard is empty. Copy a link first!', 'info', 2500);
          return;
        }

        const wrapper = pasteBtn.closest('.hero-search, .search-wrapper, .search-box, .search-row') || document;
        const input = wrapper.querySelector('input[type="text"], input[type="url"]') || document.querySelector('input[type="text"], input[type="url"]');

        if (input) {
          input.value = text.trim();
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          input.focus();
          if (typeof window.showToast === 'function') window.showToast('📋 Link pasted from clipboard!', 'success', 2500);
        }
      } catch (err) {
        const wrapper = pasteBtn.closest('.hero-search, .search-wrapper') || document;
        const input = wrapper.querySelector('input');
        if (input) {
          input.focus();
          if (typeof window.showToast === 'function') window.showToast('Press Ctrl+V (or long press) to paste', 'info', 3000);
        }
      }
    });
  }

  // ─── Universal Web Share Sheet ─────────────────────────────────
  window.shareMedia = async function (title, url) {
    const targetUrl = url || window.location.href;
    const shareTitle = title || 'MediaVault — All-in-One Video Downloader';

    if (navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: 'Download HD video with sound using MediaVault:',
          url: targetUrl,
        });
        return;
      } catch (_) {}
    }

    // Fallback: Copy link to clipboard
    try {
      await navigator.clipboard.writeText(targetUrl);
      if (typeof window.showToast === 'function') {
        window.showToast('🔗 Link copied to clipboard! Share it anywhere.', 'success', 3000);
      }
    } catch (_) {
      if (typeof window.showToast === 'function') {
        window.showToast('Could not copy link.', 'warning');
      }
    }
  };

  // ─── Universal QR Code Modal (Desktop to Phone Transfer) ───────
  window.showMediaQR = function (url, title) {
    const targetUrl = url || window.location.href;
    let backdrop = document.getElementById('mv-qr-modal');

    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'mv-qr-modal';
      backdrop.className = 'mv-modal-backdrop';
      backdrop.innerHTML = `
        <div class="mv-modal" role="dialog" aria-modal="true" aria-labelledby="qr-modal-title">
          <button class="mv-modal-close" aria-label="Close" onclick="document.getElementById('mv-qr-modal').classList.remove('open')">✕</button>
          <div style="font-size:32px; margin-bottom:8px">📱</div>
          <h3 id="qr-modal-title" style="margin-bottom:8px; font-weight:800; font-size:18px;">Scan to Open on Phone</h3>
          <p style="font-size:13px; color:var(--text-secondary); margin-bottom:16px;">Scan this QR code with your phone camera to open and download directly to your mobile device.</p>
          <div style="background:white; padding:12px; border-radius:12px; display:inline-block; box-shadow:0 2px 10px rgba(0,0,0,0.08); margin-bottom:16px;">
            <img id="mv-qr-img" src="" alt="QR Code" width="200" height="200" style="display:block; border-radius:6px;" />
          </div>
          <div>
            <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText('${encodeURI(targetUrl)}'); if(window.showToast) window.showToast('Link copied!', 'success');">📋 Copy Link</button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    }

    const qrImg = backdrop.querySelector('#mv-qr-img');
    if (qrImg) {
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(targetUrl)}`;
    }

    backdrop.classList.add('open');
  };

  // ─── Global Keyboard Shortcuts ────────────────────────────────
  function initKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      // Focus primary search input when pressing '/' or 'Ctrl+K'
      if ((e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') ||
          ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        const primaryInput = document.querySelector('.hero-search input, .search-wrapper input, input[type="url"], input[type="text"]');
        if (primaryInput) {
          primaryInput.focus();
          primaryInput.select();
        }
      }

      // Toggle Theme with 'T' (when not in input)
      if ((e.key === 't' || e.key === 'T') && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        toggleTheme();
      }

      // Close open modals with Escape
      if (e.key === 'Escape') {
        document.querySelectorAll('.mv-modal-backdrop.open').forEach(m => m.classList.remove('open'));
      }
    });
  }

  // ─── Navbar Dropdown Touch & Click Handler ───────────────────
  function init() {
    applyTheme(getTheme());

    // Bind all theme toggle buttons
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.addEventListener('click', toggleTheme);
    });

    // Initialize universal features

    initMobileNav();

    initNetworkWatcher();
    initKeyboardShortcuts();
    initUniversalPaste();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.ThemeManager = { toggle: toggleTheme, get: getTheme, apply: applyTheme };
})();
