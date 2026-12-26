const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const seo = require('../../backend/utils/pageSeo');
const read = name => readFileSync(join(__dirname, '../../frontend', name),'utf8');

test('only public page aliases redirect, preserving media URLs and profile mode', () => {
  const pages = {'/youtube-video-downloader':'youtube-video-downloader.html'};
  const q = '?url=https%3A%2F%2Fyoutu.be%2FAbCdEF12345%3Fsi%3Dabc%26t%3D1';
  for (const [from,to] of [
    ['/youtube-video-downloader.html'+q,'/youtube-video-downloader'+q],
    ['/youtube-video-downloader/','/youtube-video-downloader'],
    ['/profile?mode=gather&u=creator','/profile.html?mode=gather&u=creator'],
    ['/about','/about.html'],['/index.html'+q,'/'+q],
    ['/blog/category/tech-news/','/blog/category/tech-news'],['/blog.html','/blog']
  ]) {
    assert.equal(seo.canonicalRedirect(from,pages),to);
    assert.equal(seo.canonicalRedirect(to,pages),null);
  }
  for (const url of ['/api/youtube/info'+q, '/assets/vault/logo.svg','/blog/feed.xml','/','/unknown/']) {
    assert.equal(seo.canonicalRedirect(url,pages),null);
  }
});

test('category heading, canonical, sharing tags and schema align and empty collections stay out of search', () => {
  const blog = read('blog.html');
  const cat = {name:'Tech & Tutorials', slug:'tech-tutorials', postCount:2};
  const empty = {name:'Empty', slug:'empty', postCount:0};
  const html = seo.categoryPage(seo.categoryLinks(blog,[cat,empty]),cat,2);
  assert.match(html, /<h1>Tech &amp; Tutorials<\/h1>/);
  const schema = JSON.parse(html.match(/application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
  assert.equal(schema.url,'https://mediavault.social/blog/category/tech-tutorials');
  assert.ok(html.includes('rel="canonical" href="'+schema.url+'"'));
  assert.ok(html.includes('property="og:url" content="'+schema.url+'"'));
  assert.ok(html.includes('href="/blog/category/tech-tutorials"'));
  assert.ok(!html.includes('href="/blog/category/empty"'));
  assert.match(seo.categoryPage(blog,empty,0),/noindex, follow/);
});

test('blog metadata preserves meaningful copy and JSON even with special characters', () => {
  const post = {title:'Video & audio',excerpt:'A question? '.repeat(20)};
  assert.equal(seo.postTitle(post),'Video & audio | MediaVault');
  assert.ok(seo.postDescription(post).length<=160);
  assert.equal(seo.coverUrl('/cover.jpg'),'https://mediavault.social/cover.jpg');
  assert.equal(seo.coverUrl(''),'https://mediavault.social/assets/banner.jpg');
  const input = {title:'</script> & "quoted"'};
  assert.equal(seo.jsonLd(input).includes('<'),false);
  assert.deepEqual(JSON.parse(seo.jsonLd(input)),input);
});

test('all sitemap landing pages have matching sharing metadata, a single H1 and parseable structured data', () => {
  const paths = [...read('sitemap.xml').matchAll(/<loc>https:\/\/mediavault\.social(\/[^<]*)<\/loc>/g)]
    .map(m=>m[1]).filter(p=>!p.startsWith('/blog/'));
  assert.equal(new Set(paths).size,28);
  for (const path of paths) {
    const html = read(path==='/'?'index.html':path.slice(1).replace(/\.html$/,'')+'.html');
    const url = 'https://mediavault.social'+path;
    assert.ok(html.includes('rel="canonical" href="'+url+'"'),path);
    assert.ok(html.includes('property="og:url" content="'+url+'"'),path);
    assert.match(html,/name="twitter:card"/,path);
    assert.equal((html.match(/<h1\b/g)||[]).length,1,path);
    const scripts = [...html.matchAll(/type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length,path);
    scripts.forEach(s=>JSON.parse(s[1]));
  }
  assert.equal(readFileSync(join(__dirname,'../../frontend/assets/banner.jpg')).readUInt16BE(0),0xffd8);
});
