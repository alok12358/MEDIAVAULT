/**
 * MediaVault — blog.js v32.0
 * Controller for Public Blog Hub
 */

/**
 * Safe HTML Entity Escaper with Null/Undefined Safety
 */
function escHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// The server supplies the cards and real links for each page, filter and sort order.
document.addEventListener('DOMContentLoaded', () => {
  const query = new URLSearchParams(window.location.search);
  if (!window.location.pathname.startsWith('/blog/category/') && !query.get('search') &&
      !query.has('page') && !query.has('sort')) loadFeaturedPost();
  loadTrending();
});

/**
 * Fetch and render featured post
 */
async function loadFeaturedPost() {
  const container = document.getElementById('featured-post-container');
  if (!container) return;

  try {
    const res = await fetch('/api/blog/featured');
    const data = await res.json();
    if (data.success && Array.isArray(data.featured) && data.featured.length > 0) {
      const p = data.featured[0];
      const formattedDate = new Date(p.createdAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });

      const cover = p.coverImage || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80';
      const avatar = p.authorAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80';
      const author = p.author || 'MediaVault Team';
      const title = p.title || 'Featured Article';
      const excerpt = p.excerpt || '';
      const readTime = p.readTime || '4 min read';

      container.innerHTML = `
        <article class="featured-card-article" itemscope itemtype="https://schema.org/BlogPosting">
          <meta itemprop="headline" content="${escHtml(title)}" />
          <meta itemprop="description" content="${escHtml(excerpt)}" />
          <meta itemprop="datePublished" content="${p.createdAt}" />
          <link itemprop="url" href="/blog/${encodeURIComponent(p.slug)}" />
          <a href="/blog/${encodeURIComponent(p.slug)}" class="featured-card">
            <div class="featured-img-wrap">
              <img src="${cover}" alt="${escHtml(title)}" itemprop="image" loading="lazy" />
            </div>
            <div class="featured-content">
              <span class="post-badge">⭐ Top Featured Story</span>
              <h2>${escHtml(title)}</h2>
              <p>${escHtml(excerpt)}</p>
              <div class="featured-actions" style="margin: 12px 0 16px;">
                <span class="btn btn-primary btn-sm" style="display:inline-flex; align-items:center; gap:6px; font-weight:700; pointer-events:none;">
                  <span>Learn More</span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
                </span>
              </div>
              <div class="post-meta">
                <div class="author-pill" itemprop="author" itemscope itemtype="https://schema.org/Person">
                  <img src="${avatar}" alt="${escHtml(author)}" class="author-avatar" />
                  <span itemprop="name">${escHtml(author)}</span>
                </div>
                <span>•</span>
                <span>📅 <time datetime="${p.createdAt}">${formattedDate}</time></span>
                <span>•</span>
                <span>⏱️ ${readTime}</span>
              </div>
            </div>
          </a>
        </article>
      `;
      container.style.display = 'block';
    } else {
      container.style.display = 'none';
    }
  } catch (err) {
    console.error('Error loading featured post:', err);
    container.style.display = 'none';
  }
}

/**
 * Fetch and render trending stories in sidebar
 */
async function loadTrending() {
  const container = document.getElementById('trending-list');
  if (!container) return;

  try {
    const res = await fetch('/api/blog/posts?sort=popular&limit=4');
    const data = await res.json();

    if (data.success && Array.isArray(data.posts)) {
      let html = '';
      data.posts.forEach((p, idx) => {
        html += `
          <a href="/blog/${encodeURIComponent(p.slug)}" class="trending-item">
            <span class="trending-num">0${idx + 1}</span>
            <div class="trending-info">
              <h4>${escHtml(p.title)}</h4>
              <span>👁️ ${p.views || 0} views • ⏱️ ${p.readTime || '4 min'}</span>
            </div>
          </a>
        `;
      });
      container.innerHTML = html;
    }
  } catch (err) {
    console.error('Error loading trending posts:', err);
  }
}

/**
 * Sidebar Quick Downloader Link Router
 */
window.handleQuickDownload = function() {
  const input = document.getElementById('quick-dl-url');
  const status = document.getElementById('quick-dl-status');
  if (!input) return;

  const rawUrl = input.value.trim();
  if (!rawUrl) return;

  // Detect platform and route to specialized page
  if (rawUrl.includes('instagram.com/stories/')) {
    window.location.href = `/instagram-story-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('instagram.com/p/')) {
    window.location.href = `/instagram-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('youtube.com/shorts/')) {
    window.location.href = `/youtube-shorts-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('instagram.com/reel')) {
    window.location.href = `/instagram-reels-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('youtube.com') || rawUrl.includes('youtu.be')) {
    window.location.href = `/youtube-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('tiktok.com')) {
    window.location.href = `/tiktok-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('facebook.com') || rawUrl.includes('fb.watch')) {
    window.location.href = `/facebook-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('twitter.com') || rawUrl.includes('x.com')) {
    window.location.href = `/twitter-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('pinterest.com') || rawUrl.includes('pin.it')) {
    window.location.href = `/pinterest-video-downloader?url=${encodeURIComponent(rawUrl)}`;
  } else {
    // Default home
    window.location.href = `/?url=${encodeURIComponent(rawUrl)}`;
  }
};

/**
 * Real Newsletter Subscribe Handler
 */
window.handleNewsletterSubscribe = async function() {
  const emailInput = document.getElementById('newsletter-email-input');
  const statusEl = document.getElementById('newsletter-status');
  const submitBtn = document.getElementById('newsletter-submit-btn');
  if (!emailInput || !statusEl) return;

  const email = emailInput.value.trim();
  if (!email) return;

  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Subscribing...'; }
  statusEl.style.display = 'none';

  try {
    const res = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, source: 'blog-sidebar' })
    });
    const data = await res.json();

    if (data.success) {
      statusEl.style.background = 'rgba(34,197,94,0.12)';
      statusEl.style.color = '#22c55e';
      statusEl.style.border = '1px solid rgba(34,197,94,0.3)';
      statusEl.textContent = '✅ ' + (data.message || 'Subscribed successfully!');
      statusEl.style.display = 'block';
      emailInput.value = '';
    } else {
      statusEl.style.background = 'rgba(239,68,68,0.1)';
      statusEl.style.color = '#ef4444';
      statusEl.style.border = '1px solid rgba(239,68,68,0.2)';
      statusEl.textContent = '❌ ' + (data.error || 'Subscription failed.');
      statusEl.style.display = 'block';
    }
  } catch (err) {
    statusEl.style.background = 'rgba(239,68,68,0.1)';
    statusEl.style.color = '#ef4444';
    statusEl.style.border = '1px solid rgba(239,68,68,0.2)';
    statusEl.textContent = '❌ Network error. Please try again.';
    statusEl.style.display = 'block';
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Subscribe Free'; }
  }
};

/**
 * Back to Top Button — injected dynamically
 */
(function initBackToTop() {
  const btn = document.createElement('button');
  btn.id = 'back-to-top-btn';
  btn.innerHTML = '↑';
  btn.setAttribute('aria-label', 'Back to top');
  btn.style.cssText = `
    position:fixed; bottom:28px; right:28px; z-index:999;
    width:44px; height:44px; border-radius:50%;
    background:var(--primary); color:#fff;
    border:none; font-size:20px; font-weight:900;
    cursor:pointer; display:none;
    box-shadow:0 4px 18px rgba(0,0,0,0.25);
    transition:all 0.2s ease;
    align-items:center; justify-content:center;
  `;
  document.body.appendChild(btn);

  window.addEventListener('scroll', () => {
    btn.style.display = window.scrollY > 400 ? 'flex' : 'none';
  });

  btn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  btn.addEventListener('mouseenter', () => {
    btn.style.transform = 'scale(1.1)';
    btn.style.boxShadow = '0 6px 24px rgba(0,0,0,0.35)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.transform = 'scale(1)';
    btn.style.boxShadow = '0 4px 18px rgba(0,0,0,0.25)';
  });
})();
