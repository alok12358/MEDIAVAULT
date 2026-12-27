'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {blogListing} = require('../../backend/utils/blogListing');
const {blogEntries} = require('../../backend/utils/pageSeo');
const service = require('../../backend/services/blogService');

const read = path => readFileSync(join(__dirname, '../..', path), 'utf8');
const template = read('frontend/blog.html');
const origin = 'https://mediavault.social';
const render = (query = {}, slug) => blogListing(service, template, slug, query);
const links = html => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1].split('#')[0]);

test('unfiltered article pages have crawlable navigation and stable page-specific metadata', () => {
  const posts = service.getPosts({status:'published', limit:50000}).posts;
  const found = [];
  const totalPages = Math.ceil(posts.length / 6);
  for (let n = 1; n <= totalPages; n++) {
    const {html, status} = render(n === 1 ? {} : {page:String(n)});
    assert.equal(status, 200);
    const path = n === 1 ? '/blog' : '/blog?page=' + n;
    assert.ok(html.includes('rel="canonical" href="' + origin + path + '"'));
    assert.ok(html.includes('property="og:url" content="' + origin + path + '"'));
    assert.equal(JSON.parse(html.match(/application\/ld\+json">([\s\S]*?)<\/script>/)[1]).url, origin + path);
    assert.doesNotMatch(html, /noindex|Loading articles|LISTING_CARDS/);
    if (n < totalPages) assert.ok(links(html).includes('/blog?page=' + (n + 1)));
    if (n > 1) assert.ok(links(html).includes(n === 2 ? '/blog' : '/blog?page=' + (n - 1)));
    found.push(...[...html.matchAll(/href="\/blog\/([^"]+)" class="post-card-thumb"/g)].map(m => m[1]));
  }
  assert.deepEqual(found, posts.map(p => encodeURIComponent(p.slug)));
  assert.equal(render({page:String(totalPages + 1)}).status,404);
});

test('category pages preserve filters, normalize aliases and reject invalid pages', () => {
  assert.deepEqual(render({category:'tech-tutorials',page:'2'}), {status:301,location:'/blog/category/tech-tutorials?page=2'});
  assert.deepEqual(render({page:'1'},'instagram-guides'), {status:301,location:'/blog/category/instagram-guides'});
  assert.equal(render({},'missing-category').status,404);
  for (const page of ['-2','0','one','3x','1.5',['1','2'],'9999999999999999999']) {
    assert.equal(render({page}).status,404);
  }
  const {html} = render({page:'2'}, 'tech-tutorials');
  assert.ok(html.includes('href="https://mediavault.social/blog/category/tech-tutorials?page=2"'));
  assert.match(html,/class="cat-chip active" href="\/blog\/category\/tech-tutorials"/);
  assert.ok(links(html).includes('/blog/category/tech-tutorials'));
  assert.doesNotMatch(html, /noindex/);
  assert.match(render({},'facebook-guides').html, /noindex, follow/);
});

test('search, tags and non-default sorts are usable but excluded from indexing', () => {
  const {html} = render({sort:'oldest',search:'Instagram'});
  assert.match(html, /noindex, follow/);
  assert.match(html, /class="post-card"/);
  assert.match(html, /class="sort-btn active" id="sort-oldest"/);
  assert.ok(links(html).includes('/blog?search=Instagram&sort=popular'.replace('&','&amp;')));
  assert.deepEqual(render({tag:'Story links'}),{status:301,location:'/blog?search=Story+links'});
  const empty = render({search:'"><x-unknown> & $&'});
  assert.doesNotMatch(empty.html, /<x-unknown>/);
  assert.match(empty.html, /&lt;x-unknown&gt;/);
  assert.match(empty.html, /id="empty-state" style="display:block/);
  assert.match(empty.html, /noindex, follow/);
});

test('blog XML deduplicates, escapes paths and excludes unpublished and alternative canonicals', () => {
  const article = {slug:'news&media',status:'published',updatedAt:'2026-12-26T21:52:00Z'};
  const xml = blogEntries([article, article, {slug:'no-date',status:'published',createdAt:'2026-02-31'},
    {slug:'draft',status:'draft'}, {slug:'duplicate',status:'published',seo:{canonicalUrl:origin+'/blog/original'}}],
    [{slug:'empty',postCount:0},{slug:'videos',postCount:1}]);
  assert.equal((xml.match(/<loc>/g)||[]).length,3);
  assert.match(xml,/news%26media/);
  assert.match(xml,/<lastmod>2026-12-26<\/lastmod>/);
  assert.doesNotMatch(xml,/draft|duplicate|empty|2026-02-31/);
});

test('the homepage identifies the site and the YouTube directory lists the tools it actually links', () => {
  const schema = html => JSON.parse(html.match(/application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const site = schema(read('frontend/index.html'))[0];
  assert.equal(site['@type'],'WebSite');
  assert.equal(site.name,'MediaVault');
  assert.equal(site.url,origin+'/');
  const directory = read('frontend/youtube-tools.html');
  const items = schema(directory)[0].mainEntity.itemListElement;
  assert.deepEqual(items.map(i => i.url), [...directory.matchAll(/href="([^"]+)" class="tool-hub-card"/g)].map(m => origin + m[1]));
  assert.equal(items.length,9);
});

test('published articles link directly to the tools and the Story guide reflects feature availability', () => {
  const posts = service.getPosts({status:'published',limit:50000}).posts;
  for (const post of posts) {
    assert.doesNotMatch(post.content, /href=["']\/(?:youtube|tiktok|facebook|reels)\.html/,post.slug);
  }
  const story = posts.find(p=>p.slug==='how-to-download-instagram-stories-highlights-anonymously');
  assert.match(story.content, /cannot guarantee anonymous viewing/);
  assert.match(story.content, /href="\/instagram-story-downloader"/);
  assert.doesNotMatch(story.seo.metaTitle, /anonymously|private/i);
});
