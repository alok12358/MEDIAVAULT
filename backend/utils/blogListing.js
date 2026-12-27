'use strict';

const { escapeHtml: esc, coverUrl, categoryLinks, categoryPage } = require('./pageSeo');

const hints = {
  'instagram-guides': 'Choose the tool that matches your link. Use the <a href="/instagram-reels-downloader">Reels downloader</a> for a clip, the <a href="/instagram-video-downloader">carousel viewer</a> for a photo album or the <a href="/instagram-story-downloader">Story viewer</a> for an active Story.',
  'youtube-tips': 'Start with the <a href="/youtube-video-downloader">available video formats</a> for a single upload. If you only need a cover, open the <a href="/youtube-thumbnail-downloader">thumbnail tool</a>. Find tags, channel IDs and other publishing tools in <a href="/youtube-tools">YouTube creator tools</a>.',
  'pinterest-guides': 'Open the Pin itself before copying the link. A board contains many Pins and a still photo has no video file. Check that the preview plays, then paste the individual Pin link into the <a href="/pinterest-video-downloader">Pinterest video downloader</a>. If it opens a different website, the publisher may host the video there. Start with the original source and check permission before saving a copy.',
  'tiktok-tricks': 'To check your own clip before reposting, open the video and copy its share link. Paste it into the <a href="/tiktok-video-downloader">TikTok downloader</a> and check the preview against the original. Listen for missing music and watch the first and last frames for cut captions. If you still have your editing project, export a fresh copy from it to keep the best available quality.',
  'tech-news': 'When comparing a new camera or phone with your current setup, record the same short scene on both. Check motion in low light, listen to the voice track and open the files in your usual editor. If one file plays on your phone but fails on your computer, our <a href="/blog/social-media-video-formats-explained-mp4-webm-and-more">guide to video formats</a> explains what to check before converting it.'
};

function listingUrl(path, page, search = '', sort = 'newest') {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (sort !== 'newest') params.set('sort', sort);
  if (page > 1) params.set('page', page);
  return params.size ? path + '?' + params : path;
}

function pageLinks({page, totalPages}, href) {
  if (totalPages <= 1) return '';
  const link = (n, label) => {
    const style = n === page ? 'primary' : 'ghost';
    const current = n === page ? ' aria-current="page"' : '';
    return `<a class="btn btn-sm btn-${style}"${current} href="${esc(href(n))}#feed-title">${label}</a>`;
  };
  const links = [];
  if (page > 1) links.push(link(page - 1, '← Previous'));
  for (let n = 1; n <= totalPages; n++) {
    if (n === 1 || n === totalPages || Math.abs(page - n) <= 2) links.push(link(n, n));
    else if (Math.abs(page - n) === 3) links.push('<span aria-hidden="true">…</span>');
  }
  if (page < totalPages) links.push(link(page + 1, 'Next →'));
  return links.join(' ');
}

function postCard(p) {
  const href = '/blog/' + encodeURIComponent(p.slug);
  const title = esc(p.title);
  const author = esc(p.author || 'MediaVault Team');
  const category = esc((p.category || 'Guide').replace(/-/g, ' '));
  const avatar = p.authorAvatar ? '<img src="' + esc(coverUrl(p.authorAvatar)) + '" class="author-avatar" alt="" loading="lazy">' : '';
  return `<article class="post-card">
    <a href="${href}" class="post-card-thumb">
      <img src="${esc(coverUrl(p.coverImage))}" alt="${title}" loading="lazy" decoding="async">
    </a>
    <div class="post-card-body">
      <div style="margin-bottom:8px"><span class="post-badge" style="font-size:10px;padding:2px 8px;text-transform:uppercase">${category}</span></div>
      <h3 class="post-card-title"><a href="${href}" style="color:inherit">${title}</a></h3>
      <p class="post-card-excerpt">${esc(p.excerpt)}</p>
      <div class="post-card-cta"><a href="${href}" class="learn-more-btn" aria-label="Read ${title}">Read guide →</a></div>
      <div class="post-card-footer">
        <div class="author-pill">${avatar}<span>${author}</span></div>
        <span>${esc(p.readTime)} · ${Number(p.views) || 0} views</span>
      </div>
    </div>
  </article>`;
}

// The listing remains navigable when scripts or the optional sidebar APIs are unavailable.
function blogListing(service, template, slug, query) {
  const requested = slug || query.category;
  const category = typeof requested === 'string' && requested ? service.getCategoryBySlug(requested) : null;
  if (requested && !category) return {status: 404};
  const path = category ? '/blog/category/' + encodeURIComponent(category.slug) : '/blog';
  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isSafeInteger(page) || page < 1 || (query.page !== undefined &&
      (typeof query.page !== 'string' || !/^\d+$/.test(query.page)))) return {status: 404};
  const sort = ['popular','oldest'].includes(query.sort) ? query.sort : 'newest';
  const term = query.search ?? query.tag;
  const search = typeof term === 'string' ? term.trim() : '';
  const href = n => listingUrl(path, n, search, sort);
  if ((category && slug !== category.slug) || query.category !== undefined || query.tag !== undefined ||
      (query.page !== undefined && (page === 1 || query.page !== String(page)))) {
    return {status: 301, location: href(page)};
  }

  const { posts, pagination } = service.getPosts({
    status: 'published', category: category?.slug || '', search, sort, page, limit: 6
  });
  if (page > pagination.totalPages) return {status: 404};
  const filtered = !!search || sort !== 'newest';
  const heading = search ? 'Search results for “' + search + '”' : (category?.name || 'Latest Articles');
  let html = categoryPage(template, category, pagination.total, page, filtered);
  html = categoryLinks(html, service.getCategories(), category?.slug);
  if (category) {
    html = html.replace('<li class="active" id="hub-crumb-current">Blog</li>', () =>
      '<li><a href="/blog">Blog</a></li><li class="sep" aria-hidden="true">›</li>' +
      '<li class="active" id="hub-crumb-current">' + esc(category.name) + '</li>');
  }
  html = html
    .replace('<!-- LISTING_HINT -->', () => posts.length && !filtered && page === 1 && Object.hasOwn(hints, category?.slug)
      ? '<p class="seo-lead-text">' + hints[category.slug] + '</p>' : '')
    .replace('id="blog-search-input"', () => 'id="blog-search-input" value="' + esc(search) + '"')
    .replace('<!-- SEARCH_SORT -->', () => sort === 'newest' ? '' : '<input type="hidden" name="sort" value="' + sort + '">')
    .replace('id="feed-title">Latest Articles', () => 'id="feed-title">' + esc(heading) + (page > 1 ? ' · Page ' + page : ''))
    .replace('id="post-count-badge">Loading...', () => 'id="post-count-badge">Showing ' + posts.length + ' of ' + pagination.total + ' articles')
    .replace(/<button class="sort-btn[^"]*" id="sort-(\w+)"[^>]*>([^<]+)<\/button>/g, (_, order, label) =>
      '<a class="sort-btn' + (order === sort ? ' active' : '') + '" id="sort-' + order + '" href="' +
      esc(listingUrl(path, 1, search, order)) + '#feed-title">' + label + '</a>')
    .replace('<!-- LISTING_CARDS -->', () => posts.map(postCard).join('\n'))
    .replace('<!-- LISTING_PAGES -->', () => pageLinks(pagination, href));
  if (!posts.length) html = html.replace('id="empty-state" style="display:none;', 'id="empty-state" style="display:block;');
  return {status: 200, html};
}

module.exports = { blogListing };
