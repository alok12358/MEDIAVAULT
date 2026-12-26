'use strict';

const origin = 'https://mediavault.social';
const aliases = {
  '/index.html': '/', '/blog.html': '/blog', '/profile': '/profile.html',
  '/about': '/about.html', '/privacy': '/privacy.html', '/support': '/support.html',
  '/terms': '/terms.html', '/dmca': '/dmca.html'
};

// Preserve the complete query, including encoded media links and profile mode.
// Only normalize our own page routes. Leave API and static asset paths alone.
function canonicalRedirect(url, platforms) {
  const query = url.indexOf('?');
  const path = query < 0 ? url : url.slice(0, query);
  const trimmed = path.replace(/\/+$/, '');
  const clean = trimmed.replace(/\.html$/i, '').toLowerCase();
  let target;
  if (Object.hasOwn(platforms, clean)) target = clean;
  else if (Object.hasOwn(aliases, trimmed.toLowerCase())) target = aliases[trimmed.toLowerCase()];
  else if (Object.values(aliases).includes(trimmed) || /^\/blog\/(?:category\/)?[\w-]+$/.test(trimmed)) target = trimmed;
  if (target && target !== path) return target + (query < 0 ? '' : url.slice(query));
  return null;
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c]);
const jsonLd = obj => JSON.stringify(obj).replace(/</g, '\\u003c');
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();

function coverUrl(value) {
  if (value) {
    try {
      const image = new URL(value, origin);
      if (['http:', 'https:'].includes(image.protocol)) return image.href;
    } catch { /* Show the site card if the article has no usable image. */ }
  }
  return origin + '/assets/banner.jpg';
}

function postTitle(post) {
  const title = clean(post.seo?.metaTitle || post.title);
  const bare = title.replace(/\s*[|–—-]\s*MediaVault$/i, '');
  if (bare.length + 13 <= 60) return bare + ' | MediaVault';
  // Keep the actual headline intact, dropping redundant suffixes on long titles.
  return bare.replace(/\s*\((?:HD |Free |DRM |Private |2026 |No Watermark)[^)]*\)$/i, '')
    .replace(/\s*\| Step-by-Step Tutorial$/i, '');
}

function postDescription(post) {
  const desc = clean(post.seo?.metaDescription || post.excerpt || post.title);
  if (desc.length <= 160) return desc;
  const first = desc.slice(0, 159);
  const stop = Math.max(first.lastIndexOf('. '), first.lastIndexOf('? '), first.lastIndexOf('! '));
  return stop >= 90 ? first.slice(0,stop+1) : first.slice(0, first.lastIndexOf(' ') > 0 ? first.lastIndexOf(' ') : 158).replace(/[,.:–-]+$/, '') + '…';
}

const descriptions = {
  'instagram-guides':'Learn how to save your Instagram Reels with sound, check Story availability and choose a single photo from a carousel.',
  'youtube-tips':'Compare YouTube video formats and audio options. Find practical steps for Shorts, missing sound, thumbnails and interrupted downloads.',
  'tiktok-tricks':'Learn how to copy a public TikTok link, choose a format and check the audio and framing before saving a clip to your phone.',
  'pinterest-guides':'Learn how to tell a video Pin from an image, copy the original link and find saved Pinterest clips on your phone or computer.',
  'social-media-growth':'Plan a publishing schedule across Reels, Shorts and TikTok. Compare ways to reuse your clips while adapting captions and framing.',
  'tech-tutorials':'Get help with video and audio formats, editing software and playback. Work through common errors before starting another download.',
  'tech-news':'Read MediaVault coverage of technology announcements, new devices and tools that affect how creators record, edit and share media.'
};

function categoryPage(html, category, count) {
  const title = category.name + ' | MediaVault Blog';
  const description = descriptions[category.slug] || category.description || 'Read the latest articles in ' + category.name + ' on MediaVault.';
  const url = origin + '/blog/category/' + encodeURIComponent(category.slug);
  const schema = { '@context':'https://schema.org', '@type':'CollectionPage', name:title, description, url,
    isPartOf:{'@type':'Blog', name:'MediaVault Blog', url:origin + '/blog'} };
  const meta = {description, 'og:title':title, 'og:description':description, 'og:url':url,
    'twitter:title':title, 'twitter:description':description, robots:count ? 'index, follow' : 'noindex, follow'};
  return html
    .replace(/<title>.*?<\/title>/, () => '<title>' + escapeHtml(title) + '</title>')
    .replace(/<meta (name|property)="([^"]+)" content="[^"]*" \/>/g, (tag,key,name) =>
      Object.hasOwn(meta,name) ? '<meta ' + key + '="' + name + '" content="' + escapeHtml(meta[name]) + '" />' : tag)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, () => '<link rel="canonical" href="' + url + '" />')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, () => '<script type="application/ld+json">' + jsonLd(schema) + '</script>')
    .replace(/<h1>[^<]*<\/h1>\s*<p>[^<]*<\/p>/, () => '<h1>' + escapeHtml(category.name) + '</h1>\n      <p>' + escapeHtml(description) + '</p>');
}

function categoryLinks(html, categories) {
  const links = categories.filter(c => c.postCount > 0).map(c =>
    '<a class="cat-chip" href="/blog/category/' + encodeURIComponent(c.slug) + '">' + escapeHtml(c.name) + '</a>');
  return html.replace('<!-- Populated via JS -->', () => links.join('\n        '));
}

module.exports = {coverUrl, canonicalRedirect, categoryPage, categoryLinks, postTitle, postDescription, escapeHtml, jsonLd};
