document.addEventListener('DOMContentLoaded', () => {
  const el = id => document.getElementById(id);
  const form = el('highlight-form'), name = el('highlight-name');
  const status = el('highlight-status'), list = el('highlight-list'), media = el('highlight-media');
  const original = el('highlight-original');
  let pending = 0;
  async function openCollection(user, h) {
    const seq = ++pending;
    media.replaceChildren();
    status.textContent = 'Loading ' + h.title + '…';
    original.href = 'https://www.instagram.com/stories/highlights/' + encodeURIComponent(h.id) + '/';
    try {
      const data = await API.getHighlightItems(h.id,user);
      if (seq !== pending) return;
      if (!data.success || !data.stories?.length) throw Error();
      status.textContent = h.title + ' · ' + data.stories.length + ' items';
      data.stories.forEach((item,i)=>{
        const card = document.createElement('article');
        const preview = document.createElement(item.isVideo ? 'video' : 'img');
        preview.controls = true;
        preview.preload = 'metadata';
        preview.alt = h.title;
        preview.style.cssText = 'width:100%;max-height:65vh;object-fit:contain';
        preview.onerror = () => preview.replaceWith('Preview unavailable. Open on Instagram.');
        preview.src = item.url;
        const save = document.createElement('a');
        save.href = '/api/download?' + new URLSearchParams({url:item.url,filename:user+'_'+h.id+'_'+(i+1)});
        save.download = '';
        save.className = 'btn btn-primary';
        save.textContent = 'Download ' + (item.isVideo ? 'video' : 'photo');
        card.append(preview,save);
        media.append(card);
      });
    } catch { if (seq === pending) status.textContent = 'Media unavailable for this collection. Try opening it on Instagram.'; }
  }
  async function search(id) {
    const seq = ++pending, user = name.value.trim().replace(/^@/,'');
    list.replaceChildren(); media.replaceChildren(); original.hidden = true;
    if (!/^[a-zA-Z0-9._]{1,30}$/.test(user)) {status.textContent = 'Enter a valid Instagram username.'; return;}
    original.href = 'https://www.instagram.com/' + user + '/';
    original.hidden = false;
    status.textContent = 'Loading collections…';
    try {
      const data = await API.getHighlights(user);
      if (seq !== pending) return;
      if (!data.success || !Array.isArray(data.highlights)) throw Error();
      status.textContent = data.highlights.length ? 'Select a collection' : 'No public highlights returned.';
      for (const h of data.highlights) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-secondary';
        btn.textContent = h.title + (h.itemCount ? ' ('+h.itemCount+')' : '');
        btn.onclick = () => openCollection(user,h);
        list.append(btn);
        if (id && id === h.id) openCollection(user,h);
      }
    } catch {if (seq === pending) status.textContent = 'Unable to load public highlights. Try opening the profile on Instagram.';}
  }
  form.onsubmit = e => {e.preventDefault(); search();};
  const params = new URLSearchParams(location.search);
  if (params.get('u')) {name.value = params.get('u'); search(params.get('id'));}
});
