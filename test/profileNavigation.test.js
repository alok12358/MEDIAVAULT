const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => readFileSync(path.join(__dirname, '../frontend', name), 'utf8');

function homeSearch() {
  const listeners = {};
  const input = {
    focus() {},
    addEventListener(event, handler) { listeners[event] = handler; },
  };
  const gather = {};
  const context = vm.createContext({
    document: {
      addEventListener(_event, init) { init(); },
      getElementById: id => id === 'main-search-input' ? input : null,
      querySelector: selector => selector === '.profile-gather-link' ? gather : null,
      querySelectorAll: () => [],
    },
    localStorage: { getItem: () => null, setItem() {} },
    location: {},
    IntersectionObserver: class {},
  });
  context.window = context;
  vm.runInContext(read('js/download.js'), context);
  vm.runInContext(read('js/home.js'), context);
  return value => {
    input.value = value;
    listeners.input({ target: input });
    listeners.keydown({ key: 'Enter' });
    return { gather: gather.href, submit: context.location.href };
  };
}

test('Home exposes a direct Gather link and preserves the separate Viewer', () => {
  const html = read('index.html');
  assert.match(html, /<a class="profile-gather-link" href="\/profile\.html\?mode=gather">/);
  assert.match(html, /href="\/profile\.html" class="dropdown-item"/);
  const search = homeSearch();
  for (const value of ['@p.1', 'instagram.com/p.1/', 'https://www.instagram.com/p.1/?igsh=abc#top']) {
    assert.deepEqual(search(value), {
      gather: '/profile.html?mode=gather&u=p.1',
      submit: '/profile.html?u=p.1',
    });
  }
});

test('Switching from a profile to a media URL clears the Gather target', () => {
  const search = homeSearch();
  search('@sample');
  for (const [url, route] of [
    ['https://instagram.com/p/abc/', '/instagram-video-downloader?url='],
    ['https://instagram.com/reel/abc/', '/instagram-reels-downloader?url='],
    ['https://instagram.com/stories/sample/123/', '/instagram-story-downloader?u=sample&id=123'],
    ['https://youtube.com/shorts/abcdefghijk', '/youtube-shorts-downloader?url='],
    ['https://facebook.com/stories/sample/1', '/facebook-story-downloader?url='],
  ]) {
    assert.deepEqual(search(url), {
      gather: '/profile.html?mode=gather',
      submit: route.endsWith('?url=') ? route + encodeURIComponent(url) : route,
    });
  }
  assert.match(search('https://youtu.be/abcdefghijk').submit, /^\/youtube-video-downloader\?/);
});

test('Reject non-profile paths and unrelated hosts as Instagram usernames', () => {
  const window = {};
  vm.runInNewContext(read('js/download.js'), { window });
  for (const value of ['instagram.com', 'https://instagram.com/explore/', 'instagram.com/reels', 'https://notinstagram.com/name', 'instagram.com/name/posts', 'a'.repeat(31), 'two words']) {
    assert.equal(window.instagramProfileUsername(value), '', value);
  }
});

test('Story links preserve large IDs and reject unrelated URLs and Highlights', () => {
  const window = {};
  vm.runInNewContext(read('js/download.js'), {window});
  const parse = window.instagramStoryTarget;
  const link='https://www.instagram.com/stories/Example.1/3980123456789012345/?igsh=abc';
  assert.equal(parse(link).id,'3980123456789012345');
  assert.equal(parse(link).username,'example.1');
  assert.equal(parse('@name').username,'name');
  assert.equal(parse('instagram.com/name/').username,'name');
  assert.equal(homeSearch()(link).submit,'/instagram-story-downloader?u=example.1&id=3980123456789012345');
  for (const value of ['instagram.com/stories/highlights/123/','instagram.com/p/123/','notinstagram.com/stories/a/1/','instagram.com/stories/alice/1/2/']) {
    assert.equal(parse(value),null);
  }
});
