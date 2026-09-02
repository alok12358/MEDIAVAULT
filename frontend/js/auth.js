/* ═══════════════════════════════════════════════════════════════
   MediaVault — auth.js
   Frontend auth state management
   ═══════════════════════════════════════════════════════════════ */

const Auth = (function () {
  const TOKEN_KEY = 'mv_token';
  const USER_KEY  = 'mv_user';

  function getToken() { return localStorage.getItem(TOKEN_KEY); }
  function getUser()  {
    try { return JSON.parse(localStorage.getItem(USER_KEY)); }
    catch { return null; }
  }
  function isLoggedIn() { return !!getToken(); }

  function login(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    updateUI();
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    updateUI();
  }

  function updateUI() {
    const loggedIn = isLoggedIn();
    const user = getUser();

    // Update navbar auth elements
    document.querySelectorAll('[data-auth="show"]').forEach(el => {
      el.style.display = loggedIn ? '' : 'none';
    });
    document.querySelectorAll('[data-auth="hide"]').forEach(el => {
      el.style.display = loggedIn ? 'none' : '';
    });
    document.querySelectorAll('[data-auth="username"]').forEach(el => {
      el.textContent = user?.username || '';
    });

    // Protected page redirect
    const requiresAuth = document.body.dataset.requireAuth === 'true';
    if (requiresAuth && !loggedIn) {
      window.location.href = '/login.html?next=' + encodeURIComponent(window.location.pathname);
    }
  }

  // Init on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateUI);
  } else {
    updateUI();
  }

  // Logout button
  document.addEventListener('click', (e) => {
    if (e.target.matches('[data-action="logout"]')) {
      logout();
      window.location.href = '/';
    }
  });

  return { getToken, getUser, isLoggedIn, login, logout, updateUI };
})();

window.Auth = Auth;
