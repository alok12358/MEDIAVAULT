const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

function boot(script, API, query = '') {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, { value: '', style: {}, classList: {
        add() {}, remove() {}, toggle() {},
      }, addEventListener: (name, handler) => { handlers[name] = handler; },
      click: () => handlers.click?.(), setAttribute() {},
      append(...children) { this.children = children; } });
    }
    return elements.get(id);
  };
  const tabs = ['stories', 'highlights', 'reels'].map(tab =>
    Object.assign(el('button-' + tab), { dataset: { tab } }));
  const document = {
    getElementById: el,
    querySelectorAll: selector => selector === '.tab-btn' ? tabs : [],
    createElement: tag => ({ tag }),
    addEventListener(event, handler) { if (event === 'DOMContentLoaded') handler(); },
  };
  runInNewContext(readFileSync(resolve(__dirname, '../../frontend/js', script), 'utf8'), {
    document, window: { location: { search: query } }, URLSearchParams, API,
  });
  return el;
}
const settle = () => new Promise(setImmediate);

test('profile fallback buttons route to their own tools, never a different Instagram tool', async () => {
  const requiresLogin = async () => ({ requiresLogin: true, message: 'Instagram session required' });
  const el = boot('profile.js', { getStories: requiresLogin, getHighlights: requiresLogin, getReels: requiresLogin });
  el('username-input').value = '@owned_fixture';
  for (const [tab, route] of [['stories', 'instagram-story-downloader'], ['highlights', 'instagram-highlights-downloader']]) {
    el('button-' + tab).click();
    await settle();
    assert.ok(el(tab + '-empty').innerHTML.includes('href="/' + route + '?u=owned_fixture"'));
  }
  el('button-reels').click();
  await settle();
  assert.ok(el('reels-empty').innerHTML.includes('href="https://www.instagram.com/owned_fixture"'));
  assert.doesNotMatch(el('reels-empty').innerHTML, /instagram-highlights-downloader/);
});

test('Stories distinguishes unavailable, private, empty and network failure', async () => {
  for (const [data, message, linked] of [
    [{ requiresLogin: true }, /not available through MediaVault/, true],
    [{ isRestricted: true }, /private or restricted/, true],
    [{ stories: [] }, /No active stories were returned/, false],
    [new Error('Try again later.'), /Try again later/, false],
  ]) {
    const el = boot('stories.js', { getStories: async () => {
      if (data instanceof Error) throw data;
      return data;
    } }, '?u=owned_fixture');
    await settle();
    const error = el('stories-error-msg');
    assert.match(error.textContent, message);
    if (linked) {
      assert.equal(error.children[1].href, 'https://www.instagram.com/stories/owned_fixture/');
    } else {
      assert.equal(error.children, undefined);
    }
  }
});
