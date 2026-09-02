/* ═══════════════════════════════════════════════════════════════
   MediaVault — theme.js
   Dark / Light mode toggle with localStorage persistence
   ═══════════════════════════════════════════════════════════════ */

(function () {
  const THEME_KEY = 'mv_theme';
  const ICON_DARK  = '🌙';
  const ICON_LIGHT = '☀️';

  function getTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) return saved;
    // Default to light (Jio-style white)
    return 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);

    // Update all toggle buttons
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.setAttribute('title', theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
      btn.setAttribute('aria-label', btn.getAttribute('title'));
      btn.textContent = theme === 'dark' ? ICON_DARK : ICON_LIGHT;
    });
  }

  function toggleTheme() {
    const current = getTheme();
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  // Apply on DOM ready
  function init() {
    applyTheme(getTheme());

    // Bind all toggle buttons
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.addEventListener('click', toggleTheme);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expose globally
  window.ThemeManager = { toggle: toggleTheme, get: getTheme, apply: applyTheme };
})();
