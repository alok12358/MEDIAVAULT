/* ═══════════════════════════════════════════════════
   cookie-consent.js v3 — MediaVault
   Uses site design tokens · 300px card · auto-hide 12s
   ═══════════════════════════════════════════════════ */
(function () {
  if (localStorage.getItem('mv_ck')) return;

  var DELAY = 1800, HIDE = 12000, t;

  setTimeout(function () {
    var s = document.createElement('style');
    s.textContent =
      '@keyframes ckUp{0%{opacity:0;transform:translateY(20px)}100%{opacity:1;transform:translateY(0)}}' +
      '@keyframes ckDown{0%{opacity:1;transform:translateY(0)}100%{opacity:0;transform:translateY(14px)}}' +
      '@keyframes ckBar{0%{width:100%}100%{width:0}}' +

      '#ck{position:fixed;bottom:16px;right:16px;z-index:99999;width:300px;max-width:calc(100vw - 32px);' +
        'animation:ckUp .4s cubic-bezier(.4,0,.2,1) both;font-family:var(--font-family,"Inter",system-ui,sans-serif)}' +
      '#ck.out{animation:ckDown .28s ease both;pointer-events:none}' +

      '#ck-c{background:var(--bg-card,#fff);border:1.5px solid var(--border-subtle,#e2e8f0);' +
        'border-radius:var(--radius-lg,14px);overflow:hidden;' +
        'box-shadow:var(--shadow-raised,0 8px 24px rgba(0,87,217,.12))}' +

      '#ck-bar{height:2.5px;background:var(--gradient-main,linear-gradient(90deg,#0057d9,#60a5fa));' +
        'animation:ckBar ' + (HIDE/1000) + 's linear forwards}' +

      '#ck-b{padding:14px 14px 12px}' +

      '#ck-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}' +
      '#ck-hl{display:flex;align-items:center;gap:8px}' +
      '#ck-ico{width:30px;height:30px;border-radius:var(--radius-sm,8px);background:var(--primary-light,#e8f0fe);' +
        'display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0}' +
      '#ck-t{font-size:13px;font-weight:700;color:var(--text-primary,#0f172a);letter-spacing:-.01em}' +

      '#ck-x{width:20px;height:20px;border-radius:var(--radius-sm,6px);border:none;background:transparent;' +
        'display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--text-muted,#94a3b8);' +
        'transition:background .15s,color .15s;padding:0}' +
      '#ck-x:hover{background:var(--bg-secondary,#f1f5f9);color:var(--text-primary,#374151)}' +
      '#ck-x svg{width:11px;height:11px}' +

      '#ck-d{font-size:11.5px;color:var(--text-muted,#64748b);line-height:1.5;margin-bottom:10px}' +
      '#ck-d a{color:var(--primary,#0057d9);font-weight:600;text-decoration:none}' +
      '#ck-d a:hover{text-decoration:underline}' +

      '#ck-btns{display:flex;gap:6px}' +
      '#ck-ok{flex:1;padding:7px 0;background:var(--primary,#0057d9);color:#fff;border:none;' +
        'border-radius:var(--radius-sm,8px);font-size:12px;font-weight:700;cursor:pointer;' +
        'font-family:inherit;transition:background .15s,box-shadow .15s}' +
      '#ck-ok:hover{background:var(--primary-hover,#0049c0);box-shadow:var(--shadow-btn,0 4px 14px rgba(0,87,217,.35))}' +
      '#ck-no{padding:7px 10px;background:var(--bg-secondary,#f8fafc);color:var(--text-muted,#64748b);' +
        'border:1px solid var(--border-subtle,#e2e8f0);border-radius:var(--radius-sm,8px);' +
        'font-size:11.5px;font-weight:600;cursor:pointer;font-family:inherit;transition:background .12s,color .12s}' +
      '#ck-no:hover{background:var(--bg-card-hover,#f0f5ff);color:var(--text-secondary,#334155)}' +

      '@media(max-width:400px){#ck{right:8px;bottom:8px;width:calc(100vw - 16px)}}';
    document.head.appendChild(s);

    var el = document.createElement('div');
    el.id = 'ck';
    el.innerHTML =
      '<div id="ck-c"><div id="ck-b">' +
      '<div id="ck-h"><div id="ck-hl"><div id="ck-ico">🍪</div><span id="ck-t">Cookies & Privacy</span></div>' +
      '<button id="ck-x" title="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>' +
      '<div id="ck-d">We use cookies for analytics & ads. We never sell your data. <a href="/privacy.html">Learn more</a></div>' +
      '<div id="ck-btns"><button id="ck-ok">Accept All</button><button id="ck-no">Decline</button></div>' +
      '</div><div id="ck-bar"></div></div>';
    document.body.appendChild(el);

    function close(ok) {
      clearTimeout(t);
      localStorage.setItem('mv_ck', ok ? '1' : '0');
      el.classList.add('out');
      setTimeout(function () { try { el.remove(); } catch(e){} }, 300);
      if (ok && typeof gtag === 'function') gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted' });
    }

    document.getElementById('ck-ok').onclick = function () { close(true); };
    document.getElementById('ck-no').onclick = function () { close(false); };
    document.getElementById('ck-x').onclick  = function () { close(false); };
    t = setTimeout(function () { close(false); }, HIDE);
  }, DELAY);
})();
