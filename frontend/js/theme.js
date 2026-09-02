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
      btn.textContent = theme === 'dark' ? ICON_DARK : ICON_LIGHT;
    });

    // Update meta theme-color for mobile browser header
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.name = 'theme-color';
      document.head.appendChild(metaThemeColor);
    }
    metaThemeColor.content = theme === 'dark' ? '#090d16' : '#0057d9';
  }

  function toggleTheme() {
    const current = getTheme();
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  // ─── Universal Mobile Hamburger & Drawer Handler ──────────────
  function initMobileNav() {
    const hamburger = document.getElementById('nav-hamburger') || document.querySelector('.nav-hamburger');
    let mobileMenu = document.getElementById('nav-mobile-menu') || document.querySelector('.nav-mobile-menu');

    if (!hamburger) return;

    // Ensure backdrop exists
    let backdrop = document.getElementById('nav-backdrop') || document.querySelector('.nav-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'nav-backdrop';
      backdrop.className = 'nav-backdrop';
      document.body.appendChild(backdrop);
    }

    function toggleMenu(forceClose = false) {
      if (!mobileMenu) return;
      const isOpen = forceClose ? false : !mobileMenu.classList.contains('open');
      
      mobileMenu.classList.toggle('open', isOpen);
      backdrop.classList.toggle('open', isOpen);
      hamburger.classList.toggle('open', isOpen);
      hamburger.setAttribute('aria-expanded', String(isOpen));
      document.body.style.overflow = isOpen ? 'hidden' : '';
    }

    hamburger.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu();
    });

    backdrop.addEventListener('click', () => toggleMenu(true));

    // Close when clicking any nav link inside drawer
    if (mobileMenu) {
      mobileMenu.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => toggleMenu(true));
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

  // ─── Global Keyboard Shortcuts ────────────────────────────────
  function initKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      // Focus primary search input when pressing '/' or 'Ctrl+K'
      if ((e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') ||
          ((e.ctrlKey || e.metaKey) && e.key === 'k')) {
        e.preventDefault();
        const primaryInput = document.querySelector('input[type="url"], input[type="text"]');
        if (primaryInput) {
          primaryInput.focus();
          primaryInput.select();
        }
      }
    });
  }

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
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.ThemeManager = { toggle: toggleTheme, get: getTheme, apply: applyTheme };
})();
