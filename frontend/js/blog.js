/**
 * MediaVault — blog.js v31.0
 * Controller for Public Blog Hub
 */

let currentCategory = '';
let currentSearch = '';
let currentPage = 1;
let currentSort = 'newest';

/**
 * Sort Order Handler
 */
window.setSortOrder = function(order, btn) {
  currentSort = order;
  currentPage = 1;
  // Update active button
  document.querySelectorAll('.sort-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  loadPosts();
};


document.addEventListener('DOMContentLoaded', () => {
  // Parse URL query params
  const urlParams = new URLSearchParams(window.location.search);
  currentCategory = urlParams.get('category') || '';
  currentSearch = urlParams.get('search') || '';
  currentPage = parseInt(urlParams.get('page')) || 1;

  if (currentSearch) {
    const input = document.getElementById('blog-search-input');
    if (input) input.value = currentSearch;
  }

  loadCategories();
  loadFeaturedPost();
  loadPosts();
  loadTrending();
});

/**
 * Fetch and render categories in chips & sidebar
 */
async function loadCategories() {
  try {
    const res = await fetch('/api/blog/categories');
    const data = await res.json();
    if (!data.success || !data.categories) return;

    // Render Hero Chips
    const chipsWrap = document.getElementById('category-chips');
    if (chipsWrap) {
      const allActive = !currentCategory ? 'active' : '';
      let html = `<a href="#all" class="cat-chip ${allActive}" data-category="" onclick="window.selectCategory(event, '')">🔥 All Stories</a>`;

      data.categories.forEach(cat => {
        const isActive = currentCategory === cat.slug ? 'active' : '';
        html += `
          <a href="#${cat.slug}" class="cat-chip ${isActive}" data-category="${cat.slug}" onclick="window.selectCategory(event, '${cat.slug}')">
            ${cat.icon || '📁'} ${cat.name}
          </a>
        `;
      });
      chipsWrap.innerHTML = html;
    }

    // Render Sidebar List
    const sideList = document.getElementById('sidebar-categories');
    if (sideList) {
      let sideHtml = '';
      data.categories.forEach(cat => {
        sideHtml += `
          <li>
            <a href="javascript:void(0)" class="widget-cat-item" onclick="window.selectCategory(null, '${cat.slug}')">
              <span>${cat.icon || '📁'} ${cat.name}</span>
              <span class="count">${cat.postCount || 0}</span>
            </a>
          </li>
        `;
      });
      sideList.innerHTML = sideHtml;
    }
  } catch (err) {
    console.error('Error loading categories:', err);
  }
}

/**
 * Fetch and render featured post
 */
async function loadFeaturedPost() {
  const container = document.getElementById('featured-post-container');
  if (!container) return;

  // Don't show featured hero banner if filtering by category or search
  if (currentCategory || currentSearch) {
    container.style.display = 'none';
    return;
  }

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

      container.innerHTML = `
        <article class="featured-card-article" itemscope itemtype="https://schema.org/BlogPosting">
          <meta itemprop="headline" content="${escHtml(p.title)}" />
          <meta itemprop="description" content="${escHtml(p.excerpt)}" />
          <meta itemprop="datePublished" content="${p.createdAt}" />
          <link itemprop="url" href="/blog/${p.slug}" />
          <a href="/blog/${p.slug}" class="featured-card">
            <div class="featured-img-wrap">
              <img src="${p.coverImage}" alt="${escHtml(p.title)}" itemprop="image" loading="lazy" />
            </div>
            <div class="featured-content">
              <span class="post-badge">⭐ Top Featured Story</span>
              <h2>${escHtml(p.title)}</h2>
              <p>${escHtml(p.excerpt)}</p>
              <div class="post-meta">
                <div class="author-pill" itemprop="author" itemscope itemtype="https://schema.org/Person">
                  <img src="${p.authorAvatar}" alt="${escHtml(p.author)}" class="author-avatar" />
                  <span itemprop="name">${escHtml(p.author)}</span>
                </div>
                <span>•</span>
                <span>📅 <time datetime="${p.createdAt}">${formattedDate}</time></span>
                <span>•</span>
                <span>⏱️ ${p.readTime || '4 min read'}</span>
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
 * Fetch and render main posts grid
 */
async function loadPosts() {
  const grid = document.getElementById('posts-grid');
  const countBadge = document.getElementById('post-count-badge');
  const emptyState = document.getElementById('empty-state');
  const paginationWrap = document.getElementById('pagination-controls');

  if (!grid) return;
  grid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-muted);">Loading articles...</div>';
  if (emptyState) emptyState.style.display = 'none';

  try {
    let url = `/api/blog/posts?page=${currentPage}&limit=6`;
    if (currentCategory) url += `&category=${encodeURIComponent(currentCategory)}`;
    if (currentSearch) url += `&search=${encodeURIComponent(currentSearch)}`;

    const res = await fetch(url);
    const data = await res.json();

    if (!data.success || !data.posts || data.posts.length === 0) {
      grid.innerHTML = '';
      if (emptyState) emptyState.style.display = 'block';
      if (countBadge) countBadge.textContent = '0 articles';
      if (paginationWrap) paginationWrap.innerHTML = '';
      return;
    }

    if (countBadge) {
      countBadge.textContent = `Showing ${data.posts.length} of ${data.pagination.total} articles`;
    }

    let cardsHtml = '';
    data.posts.forEach(p => {
      const formattedDate = new Date(p.createdAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });

      cardsHtml += `
        <article class="post-card" itemscope itemtype="https://schema.org/BlogPosting">
          <meta itemprop="headline" content="${escHtml(p.title)}" />
          <meta itemprop="description" content="${escHtml(p.excerpt)}" />
          <meta itemprop="datePublished" content="${p.createdAt}" />
          <link itemprop="url" href="/blog/${p.slug}" />
          <a href="/blog/${p.slug}" class="post-card-thumb">
            <img src="${p.coverImage}" alt="${escHtml(p.title)}" itemprop="image" loading="lazy" />
          </a>
          <div class="post-card-body">
            <div style="margin-bottom:8px;">
              <span class="post-badge" style="font-size:10px; padding:2px 8px;">${p.category ? p.category.replace('-', ' ') : 'Guide'}</span>
            </div>
            <a href="/blog/${p.slug}" style="text-decoration:none;">
              <h3 class="post-card-title">${escHtml(p.title)}</h3>
            </a>
            <p class="post-card-excerpt" itemprop="abstract">${escHtml(p.excerpt)}</p>
            <div class="post-card-footer">
              <div class="author-pill" itemprop="author" itemscope itemtype="https://schema.org/Person">
                <img src="${p.authorAvatar}" alt="${escHtml(p.author)}" class="author-avatar" />
                <span itemprop="name">${escHtml(p.author)}</span>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <span>⏱️ ${p.readTime || '3 min'}</span>
                <span>•</span>
                <span>👁️ ${p.views || 0}</span>
              </div>
            </div>
          </div>
        </article>
      `;
    });

    grid.innerHTML = cardsHtml;

    // Render pagination
    if (paginationWrap && data.pagination) {
      const { page, totalPages } = data.pagination;
      if (totalPages <= 1) {
        paginationWrap.innerHTML = '';
      } else {
        let pgHtml = '';
        if (page > 1) {
          pgHtml += `<button class="btn btn-ghost btn-sm" onclick="window.goToPage(${page - 1})">← Previous</button>`;
        }
        for (let i = 1; i <= totalPages; i++) {
          const activeClass = i === page ? 'btn-primary' : 'btn-ghost';
          pgHtml += `<button class="btn ${activeClass} btn-sm" onclick="window.goToPage(${i})">${i}</button>`;
        }
        if (page < totalPages) {
          pgHtml += `<button class="btn btn-ghost btn-sm" onclick="window.goToPage(${page + 1})">Next →</button>`;
        }
        paginationWrap.innerHTML = pgHtml;
      }
    }
  } catch (err) {
    console.error('Error loading posts:', err);
    grid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ef4444;">Failed to load posts. Please refresh.</div>';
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
          <a href="/blog/${p.slug}" class="trending-item">
            <span class="trending-num">0${idx + 1}</span>
            <div class="trending-info">
              <h4>${p.title}</h4>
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
 * Search Handler
 */
window.handleBlogSearch = function() {
  const input = document.getElementById('blog-search-input');
  currentSearch = input ? input.value.trim() : '';
  currentPage = 1;

  const feedTitle = document.getElementById('feed-title');
  if (feedTitle) {
    feedTitle.textContent = currentSearch ? `Search Results for "${currentSearch}"` : 'Latest Articles';
  }

  loadFeaturedPost();
  loadPosts();
};

/**
 * Select Category Filter
 */
window.selectCategory = function(e, categorySlug) {
  if (e) e.preventDefault();
  currentCategory = categorySlug;
  currentPage = 1;

  // Update chip active states
  const chips = document.querySelectorAll('.cat-chip');
  chips.forEach(chip => {
    if (chip.getAttribute('data-category') === categorySlug) {
      chip.classList.add('active');
    } else {
      chip.classList.remove('active');
    }
  });

  const feedTitle = document.getElementById('feed-title');
  if (feedTitle) {
    feedTitle.textContent = categorySlug 
      ? `Articles in ${categorySlug.replace('-', ' ').toUpperCase()}` 
      : 'Latest Articles';
  }

  loadFeaturedPost();
  loadPosts();
};

/**
 * Reset filters
 */
window.clearFilters = function() {
  currentCategory = '';
  currentSearch = '';
  currentPage = 1;
  const input = document.getElementById('blog-search-input');
  if (input) input.value = '';
  window.selectCategory(null, '');
};

/**
 * Pagination click handler
 */
window.goToPage = function(page) {
  currentPage = page;
  loadPosts();
  window.scrollTo({ top: 400, behavior: 'smooth' });
};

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
  if (rawUrl.includes('instagram.com/reel')) {
    window.location.href = `/reels.html?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('youtube.com') || rawUrl.includes('youtu.be')) {
    window.location.href = `/youtube.html?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('tiktok.com')) {
    window.location.href = `/tiktok.html?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('facebook.com') || rawUrl.includes('fb.watch')) {
    window.location.href = `/facebook.html?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('twitter.com') || rawUrl.includes('x.com')) {
    window.location.href = `/twitter.html?url=${encodeURIComponent(rawUrl)}`;
  } else if (rawUrl.includes('pinterest.com') || rawUrl.includes('pin.it')) {
    window.location.href = `/pinterest.html?url=${encodeURIComponent(rawUrl)}`;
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

