/**
 * MediaVault — blog-post.js
 * Controller for Single Blog Post Reader View
 */

let currentPost = null;

document.addEventListener('DOMContentLoaded', () => {
  initReadingProgressBar();
  loadPostDetails();
});

/**
 * Reading progress bar scroll listener
 */
function initReadingProgressBar() {
  const progressBar = document.getElementById('reading-progress');
  if (!progressBar) return;

  window.addEventListener('scroll', () => {
    const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = (window.scrollY / totalHeight) * 100;
    progressBar.style.width = `${Math.min(100, Math.max(0, progress))}%`;
  });
}

/**
 * Determine post slug from URL path or query params
 */
function getPostSlug() {
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  // If path is /blog/:slug
  if (pathParts[0] === 'blog' && pathParts.length > 1) {
    return pathParts[1];
  }

  // Fallback to query param: /blog-post.html?slug=...
  const params = new URLSearchParams(window.location.search);
  return params.get('slug') || '';
}

/**
 * Load post data from API
 */
async function loadPostDetails() {
  const slug = getPostSlug();
  const serverRendered = !!document.getElementById('post-schema-jsonld');
  if (!slug) {
    window.location.href = '/blog';
    return;
  }

  try {
    const res = await fetch(`/api/blog/posts/${encodeURIComponent(slug)}`);
    const data = await res.json();

    if (!data.success || !data.post) {
      if (serverRendered) return;
      document.getElementById('post-title').textContent = 'Article Not Found';
      document.getElementById('post-content').innerHTML = `
        <div style="text-align:center; padding: 40px 0;">
          <p>The requested article could not be found or has been moved.</p>
          <a href="/blog" class="btn btn-primary btn-sm" style="margin-top:16px;">Browse All Articles</a>
        </div>
      `;
      return;
    }

    currentPost = data.post;
    renderPost(data.post, data.related || []);
  } catch (err) {
    console.error('Error loading post:', err);
    if (serverRendered) return;
    document.getElementById('post-content').innerHTML = `
      <div style="color:red; text-align:center; padding:40px;">
        Failed to load article. Please check your internet connection.
      </div>
    `;
  }
}

/**
 * Render Post into DOM
 */
function renderPost(post, relatedPosts) {
  // Dynamic SEO Meta Tags, Canonical Link & Schema.org JSON-LD
  if (!document.getElementById('post-schema-jsonld')) updatePostSeoAndSchema(post);

  // Breadcrumbs
  const crumbCategory = document.getElementById('crumb-category');
  const crumbTitle = document.getElementById('crumb-title');
  const catSlug = post.category || 'guides';
  const catCleanName = catSlug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  if (crumbCategory) {
    crumbCategory.textContent = catCleanName;
    crumbCategory.href = `/blog/category/${encodeURIComponent(catSlug)}`;
  }
  if (crumbTitle) {
    crumbTitle.textContent = post.title;
  }

  // Category Badge
  const catBadge = document.getElementById('post-category-badge');
  if (catBadge) {
    catBadge.textContent = catCleanName;
  }

  // Title
  const titleEl = document.getElementById('post-title');
  if (titleEl) titleEl.textContent = post.title;

  // Author & Meta Info
  const authorAvatar = document.getElementById('author-avatar');
  const authorName = document.getElementById('author-name');
  const authorRole = document.getElementById('author-role');
  const postDate = document.getElementById('post-date');
  const postReadTime = document.getElementById('post-read-time');
  const postViews = document.getElementById('post-views');

  if (authorAvatar && post.authorAvatar) authorAvatar.src = post.authorAvatar;
  if (authorName && post.author) authorName.textContent = post.author;
  if (authorRole && post.authorRole) authorRole.textContent = post.authorRole;

  if (postDate) {
    const formattedDate = new Date(post.createdAt).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });
    postDate.textContent = `📅 ${formattedDate}`;
    postDate.setAttribute('datetime', post.createdAt);
  }

  if (postReadTime) postReadTime.textContent = `⏱️ ${post.readTime || '4 min read'}`;
  if (postViews) postViews.textContent = `👁️ ${post.views || 1} views`;

  // Cover Image
  const coverEl = document.getElementById('post-cover');
  if (coverEl) {
    if (post.coverImage) coverEl.src = post.coverImage;
    coverEl.alt = post.title;
  }

  // Content
  const contentEl = document.getElementById('post-content');
  if (contentEl && !document.getElementById('post-schema-jsonld')?.hasAttribute('data-ssr')) {
    contentEl.innerHTML = post.content || `<p>${post.excerpt}</p>`;
  }

  // Contextual In-Article Downloader CTA (Tailored by platform)
  configureInArticleCta(post.category);

  // Author Bio Card
  const bioAvatar = document.getElementById('bio-avatar');
  const bioName = document.getElementById('bio-name');
  const bioRole = document.getElementById('bio-role');
  if (bioAvatar && post.authorAvatar) bioAvatar.src = post.authorAvatar;
  if (bioName && post.author) bioName.textContent = post.author;
  if (bioRole && post.authorRole) bioRole.textContent = post.authorRole;

  // Tags
  const tagsWrap = document.getElementById('post-tags-wrap');
  if (tagsWrap && Array.isArray(post.tags) && post.tags.length > 0) {
    let tagsHtml = '<span style="font-size:12px; font-weight:700; color:var(--text-muted);">TAGS:</span>';
    post.tags.forEach(t => {
      tagsHtml += `<a href="/blog?search=${encodeURIComponent(t)}" class="cat-chip" style="font-size:11px; padding:3px 10px;">#${escHtml(t)}</a>`;
    });
    tagsWrap.innerHTML = tagsHtml;
  } else if (tagsWrap) {
    tagsWrap.style.display = 'none';
  }

  // Build Table of Contents
  generateTableOfContents();

  // Reaction Widget
  initReactionWidget(post.slug);

  // Next / Previous Navigation
  initNextPrevNav(post.slug);

  // Code Copy Buttons (after content rendered)
  setTimeout(initCodeCopyButtons, 100);

  // Render Related Posts
  renderRelatedPosts(relatedPosts);
}

/**
 * Dynamic Client-Side SEO & Schema.org JSON-LD Injector
 */
function updatePostSeoAndSchema(post) {
  const canonicalUrl = post.seo?.canonicalUrl || `https://mediavault.social/blog/${post.slug}`;
  const metaTitle = post.seo?.metaTitle || `${post.title} — MediaVault`;
  const metaDesc = post.seo?.metaDescription || post.excerpt || '';
  const keywords = post.seo?.keywords || (Array.isArray(post.tags) ? post.tags.join(', ') : '');
  const ogImg = post.seo?.ogImage || post.coverImage || 'https://mediavault.social/assets/banner.jpg';
  const schemaType = post.seo?.schemaType || 'BlogPosting';

  // 1. Page Title
  document.title = metaTitle.includes('MediaVault') ? metaTitle : `${metaTitle} — MediaVault`;

  // 2. Canonical Link
  let canonicalEl = document.querySelector('link[rel="canonical"]');
  if (!canonicalEl) {
    canonicalEl = document.createElement('link');
    canonicalEl.setAttribute('rel', 'canonical');
    document.head.appendChild(canonicalEl);
  }
  canonicalEl.setAttribute('href', canonicalUrl);

  // 3. Helper to update or set meta
  const setMeta = (name, content, isProp = false) => {
    if (!content) return;
    const selector = isProp ? `meta[property="${name}"]` : `meta[name="${name}"]`;
    let meta = document.querySelector(selector);
    if (!meta) {
      meta = document.createElement('meta');
      if (isProp) meta.setAttribute('property', name);
      else meta.setAttribute('name', name);
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', content);
  };

  setMeta('description', metaDesc);
  if (keywords) setMeta('keywords', keywords);

  // Open Graph
  setMeta('og:title', metaTitle, true);
  setMeta('og:description', metaDesc, true);
  setMeta('og:image', ogImg, true);
  setMeta('og:url', canonicalUrl, true);
  setMeta('og:type', 'article', true);

  // Twitter
  setMeta('twitter:card', 'summary_large_image');
  setMeta('twitter:title', metaTitle);
  setMeta('twitter:description', metaDesc);
  setMeta('twitter:image', ogImg);

  // 4. Schema.org JSON-LD
  let schemaEl = document.getElementById('post-schema-jsonld');
  if (!schemaEl) {
    schemaEl = document.createElement('script');
    schemaEl.id = 'post-schema-jsonld';
    schemaEl.type = 'application/ld+json';
    document.head.appendChild(schemaEl);
  }

  const jsonLdGraph = [
    {
      "@context": "https://schema.org",
      "@type": schemaType,
      "mainEntityOfPage": {
        "@type": "WebPage",
        "@id": canonicalUrl
      },
      "headline": post.title,
      "description": metaDesc,
      "image": [ogImg],
      "datePublished": post.createdAt,
      "dateModified": post.updatedAt || post.createdAt,
      "author": {
        "@type": "Person",
        "name": post.author || "MediaVault Team",
        "jobTitle": post.authorRole || "Social Media Specialist"
      },
      "publisher": {
        "@type": "Organization",
        "name": "MediaVault",
        "logo": {
          "@type": "ImageObject",
          "url": "https://mediavault.social/assets/banner.jpg"
        }
      },
      "keywords": keywords
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        {
          "@type": "ListItem",
          "position": 1,
          "name": "Home",
          "item": "https://mediavault.social/"
        },
        {
          "@type": "ListItem",
          "position": 2,
          "name": "Blog",
          "item": "https://mediavault.social/blog"
        },
        {
          "@type": "ListItem",
          "position": 3,
          "name": (post.seo?.metaTitle || post.title || "Article").trim(),
          "item": canonicalUrl
        }
      ]
    }
  ];

  // Auto-detect FAQ in post content
  const faqItems = extractFaqItems(post.content);
  if (faqItems.length > 0) {
    jsonLdGraph.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": faqItems.map(item => ({
        "@type": "Question",
        "name": item.question,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": item.answer
        }
      }))
    });
  }

  schemaEl.textContent = JSON.stringify(jsonLdGraph);

  // Clean URL in browser address bar without page reload
  if (window.location.pathname !== `/blog/${post.slug}`) {
    window.history.replaceState({ slug: post.slug }, '', `/blog/${post.slug}`);
  }
}

/**
 * Extract FAQ items from post HTML for FAQPage Schema
 */
function extractFaqItems(html) {
  if (!html) return [];
  const items = [];
  const temp = document.createElement('div');
  temp.innerHTML = html;

  const faqDivs = temp.querySelectorAll('.faq-item');
  if (faqDivs.length > 0) {
    faqDivs.forEach(div => {
      const qEl = div.querySelector('h2, h3, h4, strong');
      const aEl = div.querySelector('p');
      if (qEl && aEl) {
        const q = qEl.textContent.replace(/^[Qq]:\s*/, '').trim();
        const a = aEl.textContent.replace(/^[Aa]:\s*/, '').trim();
        if (q && a) items.push({ question: q, answer: a });
      }
    });
  }

  if (items.length === 0) {
    const details = temp.querySelectorAll('details');
    details.forEach(d => {
      const q = d.querySelector('summary')?.textContent?.trim();
      const p = d.querySelector('p');
      const a = p ? p.textContent.trim() : d.textContent.replace(q || '', '').trim();
      if (q && a) items.push({ question: q, answer: a });
    });
  }

  return items;
}

/**
 * Generate Sticky Table of Contents with SEO Anchor Slugs
 */
function generateTableOfContents() {
  const contentEl = document.getElementById('post-content');
  const tocList = document.getElementById('toc-list');
  if (!contentEl || !tocList) return;

  const headings = contentEl.querySelectorAll('h2, h3');
  if (headings.length === 0) {
    const sidebar = document.getElementById('toc-sidebar');
    if (sidebar) sidebar.style.display = 'none';
    return;
  }

  let tocHtml = '';
  headings.forEach((h, index) => {
    // Generate clean semantic anchor id for Google rich section snippets
    const cleanId = h.textContent
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const id = h.id || cleanId || `heading-${index}`;
    h.id = id;

    const isSub = h.tagName.toLowerCase() === 'h3';
    const paddingLeft = isSub ? '16px' : '0px';

    tocHtml += `
      <li style="padding-left: ${paddingLeft};">
        <a href="#${id}" class="toc-link" data-id="${id}">
          ${h.textContent}
        </a>
      </li>
    `;
  });

  tocList.innerHTML = tocHtml;

  // Active heading spy on scroll
  const tocLinks = document.querySelectorAll('.toc-link');
  window.addEventListener('scroll', () => {
    let fromTop = window.scrollY + 120;
    headings.forEach(h => {
      if (h.offsetTop <= fromTop && (h.offsetTop + h.offsetHeight) > fromTop) {
        tocLinks.forEach(link => {
          if (link.getAttribute('data-id') === h.id) {
            link.classList.add('active');
          } else {
            link.classList.remove('active');
          }
        });
      }
    });
  });
}

/**
 * Render Related Posts Grid with Semantic Microdata
 */
function renderRelatedPosts(related) {
  const grid = document.getElementById('related-posts-grid');
  if (!grid) return;

  if (!Array.isArray(related) || related.length === 0) {
    grid.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">No related articles at this time.</p>';
    return;
  }

  let html = '';
  related.slice(0, 3).forEach(p => {
    html += `
      <article class="post-card" itemscope itemtype="https://schema.org/BlogPosting">
        <meta itemprop="headline" content="${escHtml(p.title)}" />
        <link itemprop="url" href="/blog/${p.slug}" />
        <a href="/blog/${p.slug}" class="post-card-thumb" style="height:150px;">
          <img src="${p.coverImage}" alt="${escHtml(p.title)}" itemprop="image" loading="lazy" />
        </a>
        <div class="post-card-body" style="padding: 12px 16px;">
          <a href="/blog/${p.slug}" style="text-decoration:none;">
            <h4 class="post-card-title" style="font-size:14.5px;">${escHtml(p.title)}</h4>
          </a>
          <div style="font-size:12px; color:var(--text-muted); margin-top:8px;">
            <span>⏱️ ${p.readTime || '3 min'}</span> • <span>👁️ ${p.views || 0}</span>
          </div>
        </div>
      </article>
    `;
  });

  grid.innerHTML = html;
}

/**
 * Configure Contextual In-Article CTA box based on article platform
 */
function configureInArticleCta(category) {
  const box = document.getElementById('article-downloader-box');
  if (!box) return;

  const titleEl = box.querySelector('h3');
  const descEl = box.querySelector('p');
  const inputEl = document.getElementById('in-article-url');
  const btnEl = box.querySelector('button');

  const configs = {
    'instagram-guides': {
      title: '⚡ Download Instagram Reels & Stories with Audio Free',
      desc: 'Check available photos, videos and audio on a public post, Reel or active Story.',
      placeholder: 'Paste Instagram Reel or Post link...',
      btn: 'Check Instagram link'
    },
    'youtube-tips': {
      title: '▶️ Preview a YouTube video or Short',
      desc: 'Choose an available video format or save permitted audio as MP3.',
      placeholder: 'Paste YouTube Video or Shorts link...',
      btn: 'Check formats'
    },
    'tiktok-tricks': {
      title: '🎵 Save TikTok Videos Without Watermark Free',
      desc: 'Download clean TikTok videos with original sound intact for high-impact content repurposing.',
      placeholder: 'Paste TikTok video link...',
      btn: 'Download TikTok Clean 🚀'
    },
    'facebook-guides': {
      title: '📘 Save Facebook Videos & Watch Clips in 1080p Full HD',
      desc: 'Download Facebook Watch, public Reels, and clips in HD with no software required.',
      placeholder: 'Paste Facebook video link...',
      btn: 'Download FB Video 🚀'
    },
    'twitter-guides': {
      title: '🐦 Download X / Twitter Videos & GIFs in High Quality',
      desc: 'Save Twitter video clips, MP4 videos, and animated GIFs from posts instantly.',
      placeholder: 'Paste X / Twitter post link...',
      btn: 'Download X Video 🚀'
    },
    'pinterest-guides': {
      title: '📌 Download Pinterest Video Pins to Camera Roll',
      desc: 'Extract and save Pinterest video pins and idea clips in original resolution without watermark.',
      placeholder: 'Paste Pinterest pin link...',
      btn: 'Download Pin HD 🚀'
    }
  };

  const cfg = configs[category] || {
    title: '⚡ Download Social Media Videos with Audio Free',
    desc: 'Paste a public link to check the available formats and save a permitted copy.',
    placeholder: 'Paste Instagram Reel, YouTube, TikTok or Pinterest link...',
    btn: 'Check link'
  };

  if (titleEl) titleEl.textContent = cfg.title;
  if (descEl) descEl.textContent = cfg.desc;
  if (inputEl) inputEl.placeholder = cfg.placeholder;
  if (btnEl) btnEl.textContent = cfg.btn;
}

/**
 * In-Article Downloader Redirect Handler
 */
window.handleInArticleDownload = function() {
  const input = document.getElementById('in-article-url');
  if (!input) return;

  const rawUrl = input.value.trim();
  if (!rawUrl) {
    showToast('Please paste a video URL first!', 3000);
    return;
  }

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
    window.location.href = `/?url=${encodeURIComponent(rawUrl)}`;
  }
};

/**
 * Social Sharing Handler
 */
window.sharePost = function(platform) {
  const url = window.location.href;
  const title = currentPost ? currentPost.title : document.title;

  switch (platform) {
    case 'whatsapp':
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(title + ' ' + url)}`, '_blank');
      break;
    case 'twitter':
      window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`, '_blank');
      break;
    case 'facebook':
      window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, '_blank');
      break;
    case 'copy':
      navigator.clipboard.writeText(url).then(() => {
        showToast('✅ Link copied to clipboard!');
      }).catch(() => {
        prompt('Copy link:', url);
      });
      break;
  }
};

/**
 * Reaction Widget (👍/👎) — stored in localStorage per post
 */
function initReactionWidget(slug) {
  const reactionEl = document.getElementById('post-reactions');
  if (!reactionEl) return;

  const storageKey = `mv_reaction_${slug}`;
  const existing = localStorage.getItem(storageKey);

  const getLikes = () => parseInt(localStorage.getItem(`mv_likes_${slug}`) || '0');
  const getDislikes = () => parseInt(localStorage.getItem(`mv_dislikes_${slug}`) || '0');

  function render() {
    const liked = existing === 'like';
    const disliked = existing === 'dislike';
    reactionEl.innerHTML = `
      <div class="post-reaction-bar">
        <span class="reaction-label">Was this helpful?</span>
        <button class="reaction-btn ${liked ? 'liked' : ''}" id="btn-like" onclick="window.handleReaction('like', '${slug}')">
          👍 <span class="reaction-count">${getLikes()}</span>
        </button>
        <button class="reaction-btn ${disliked ? 'disliked' : ''}" id="btn-dislike" onclick="window.handleReaction('dislike', '${slug}')">
          👎 <span class="reaction-count">${getDislikes()}</span>
        </button>
        ${liked || disliked ? '<span style="font-size:12px; color:var(--text-muted);">Thank you for your feedback!</span>' : ''}
      </div>
    `;
  }

  render();
}

window.handleReaction = function(type, slug) {
  const storageKey = `mv_reaction_${slug}`;
  const existing = localStorage.getItem(storageKey);
  if (existing) return; // Already voted

  localStorage.setItem(storageKey, type);
  const countKey = type === 'like' ? `mv_likes_${slug}` : `mv_dislikes_${slug}`;
  const current = parseInt(localStorage.getItem(countKey) || '0');
  localStorage.setItem(countKey, current + 1);

  initReactionWidget(slug);
  showToast(type === 'like' ? '👍 Thanks for the feedback!' : '👎 We\'ll work to improve this!', 3000);
};

/**
 * Next / Previous Article Navigation
 */
async function initNextPrevNav(currentSlug) {
  const container = document.getElementById('post-next-prev-wrap');
  if (!container) return;

  try {
    const res = await fetch('/api/blog/posts?limit=100&sort=newest');
    const data = await res.json();
    if (!data.success || !data.posts) return;

    const posts = data.posts;
    const idx = posts.findIndex(p => p.slug === currentSlug);
    if (idx === -1) return;

    const prev = posts[idx + 1] || null; // Older
    const next = posts[idx - 1] || null; // Newer

    if (!prev && !next) return;

    container.innerHTML = `
      <div class="post-next-prev">
        ${prev ? `
          <a href="/blog/${prev.slug}" class="post-nav-item prev">
            <span class="post-nav-label">← Previous Article</span>
            <span class="post-nav-title">${escHtml(prev.title)}</span>
          </a>
        ` : '<div></div>'}
        ${next ? `
          <a href="/blog/${next.slug}" class="post-nav-item next">
            <span class="post-nav-label">Next Article →</span>
            <span class="post-nav-title">${escHtml(next.title)}</span>
          </a>
        ` : '<div></div>'}
      </div>
    `;
  } catch (_) {}
}

/**
 * Add "Copy" buttons to all <pre><code> blocks
 */
function initCodeCopyButtons() {
  const preBlocks = document.querySelectorAll('.post-body pre');
  preBlocks.forEach(pre => {
    if (pre.querySelector('.code-copy-btn')) return; // Already added
    const btn = document.createElement('button');
    btn.className = 'code-copy-btn';
    btn.textContent = 'Copy';
    btn.onclick = function() {
      const code = pre.querySelector('code');
      const text = code ? code.textContent : pre.textContent;
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = '✓ Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
      }).catch(() => {
        btn.textContent = 'Failed';
        setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
      });
    };
    pre.appendChild(btn);
  });
}

/**
 * Toast notification for post page
 */
function showToast(message, duration = 3000) {
  let container = document.getElementById('post-toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'post-toast-container';
    container.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:9999;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.style.cssText = 'background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:24px;padding:10px 20px;font-size:13px;font-weight:700;color:var(--text-primary);box-shadow:0 4px 20px rgba(0,0,0,0.15);animation:fadeIn 0.3s ease;pointer-events:all;';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => { if (toast.parentElement) toast.remove(); }, duration);
}

function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
