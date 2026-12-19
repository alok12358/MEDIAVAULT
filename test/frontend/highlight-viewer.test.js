const {test} = require('node:test');
const assert = require('node:assert/strict');
const {runInNewContext} = require('node:vm');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const settle = () => new Promise(setImmediate);
function viewer(getHighlightItems) {
  const elements = new Map();
  const createElement = tag => ({tag,children:[],style:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]}});
  function el(id) {
    if (!elements.has(id)) elements.set(id,createElement('div'));
    return elements.get(id);
  }
  runInNewContext(readFileSync(resolve(__dirname,'../../frontend/js/highlights.js'),'utf8'),{
    document:{createElement,getElementById:el,addEventListener:(_,fn)=>fn()},
    URLSearchParams,location:{search:'?u=example'},
    API:{getHighlights:async()=>({success:true,highlights:[{id:'123',title:'Test'}]}),getHighlightItems}
  });
  return el;
}
test('highlight click uses selected public user and preserves signed URL in download',async()=>{
  const url='https://video.cdninstagram.com/sample.mp4?x=1&y=2';
  const el=viewer(async(id,user)=>{
    assert.equal(id,'123');assert.equal(user,'example');
    return {success:true,stories:[{url,isVideo:true}]};
  });
  await settle();
  await el('highlight-list').children[0].onclick();
  const [preview,link]=el('highlight-media').children[0].children;
  assert.equal(preview.tag,'video');assert.equal(preview.src,url);
  assert.equal(new URL(link.href,'https://mediavault.social').searchParams.get('url'),url);
});
test('no bogus download when provider requires authentication',async()=>{
  const el=viewer(async()=>{throw Error('login required')});
  await settle();await el('highlight-list').children[0].onclick();
  assert.equal(el('highlight-media').children.length,0);
  assert.match(el('highlight-status').textContent,/unavailable/);
});
