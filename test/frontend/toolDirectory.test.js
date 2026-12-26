const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const read = path => readFileSync(join(__dirname, '../..', path), 'utf8');

test('all tools are linked, with canonical metadata and both sitemap sources aligned', () => {
  const server = read('backend/server.js');
  const sitemap = read('frontend/sitemap.xml');
  const directory = read('frontend/index.html').split('id="platforms"')[1].split('id="why"')[0];
  const routes = [...server.matchAll(/'(\/(?:[\w-]+-downloader|youtube-[\w-]+))': '([\w-]+\.html)'/g)]
    .map(([,route,file]) => [route,file]);
  routes.push(['/profile.html','profile.html']);
  assert.ok(routes.length >= 22);
  assert.ok(directory.includes('href="/profile.html?mode=gather"'));
  const titles = new Set();
  for (const [route,file] of [...routes,['/','index.html']]) {
    if (route !== '/') assert.ok(directory.includes('href="' + route + '"'), route);
    const html = read('frontend/' + file);
    const url = 'https://mediavault.social' + route;
    assert.ok(html.includes('rel="canonical" href="' + url + '"'), route);
    assert.ok(html.includes('property="og:url" content="' + url + '"'), route);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1, route);
    const title = html.match(/<title>(.*?)<\/title>/)[1];
    assert.ok(!titles.has(title), title);
    titles.add(title);
    const schema = JSON.parse(html.match(/type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal((schema[0] || schema).url, url);
    if (!html.includes('noindex')) {
      assert.ok(sitemap.includes('<loc>' + url + '</loc>'), route);
      assert.ok(server.includes("loc: '" + url + "'"), route);
    }
  }
});

test('YouTube combines duplicate lookups and builds 720p and MP3 links', async () => {
  const vm = require('node:vm');
  function element() {
    return {
      style: {}, children: [], classList: {add(){}, remove(){}, toggle(){}},
      setAttribute(key,value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      addEventListener(key,fn) { this['on'+key] = fn; },
      click() { this.onclick(); },
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { this.append(node); },
      querySelectorAll() { return this.children; },
      querySelector() { return this.children[0]; }
    };
  }
  const input = element(), grid = element(), download = element(), get = element();
  const ids = {'yt-url-input':input,'quality-grid':grid,'yt-download-btn':download,'get-yt-btn':get};
  let calls = 0;
  const context = {
    URL, URLSearchParams, window:{location:{search:'?url=https://youtu.be/abcdefghijk'}},
    history:{replaceState(){}},
    document:{getElementById: id => ids[id],createElement: element, addEventListener: (_,fn) => fn()},
    API:{async getYouTubeInfo() {
      calls++;
      return {qualities:[{formatId:'1080p',label:'1080p'}, {formatId:'720p_instant',label:'720p HD (Instant)'}, {formatId:'mp3_best',type:'audio',label:'MP3'}]};
    }}
  };
  vm.runInNewContext(read('frontend/js/youtube.js'),context);
  get.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,1);
  assert.match(download.href,/formatId=720p_instant/);
  assert.equal(download.textContent, 'Download 720p HD');
  grid.children[2].click();
  assert.match(download.href,/type=audio/);
  assert.equal(download.download.endsWith('.mp3'),true);
});
