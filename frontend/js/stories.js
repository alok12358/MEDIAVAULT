// Public Instagram Stories. Only catalog-backed, same-origin media URLs are used.
document.addEventListener('DOMContentLoaded', () => {
  const el = id => document.getElementById(id);
  const input = el('stories-username-input');
  const submit = el('get-stories-btn');
  const viewer = el('story-fullscreen');
  const list = el('stories-container');
  const image = el('sv-img');
  const video = el('sv-video');
  const save = el('sv-download');
  const retry = el('story-retry');
  const open = el('story-open');
  let stories = [], current = 0, username = '', timer, request, renderId = 0;
  if (!input || !submit || !viewer) return;

  function state(name) {
    for (const role of ['result','loading','error']) el('stories-' + role).classList.toggle('hidden',role !== name);
    submit.disabled = name === 'loading';
    submit.classList.toggle('loading',submit.disabled);
    input.setAttribute('aria-busy',String(submit.disabled));
  }

  function message(text, target, canRetry) {
    el('stories-error-msg').textContent = text;
    retry.hidden = !canRetry;
    open.hidden = !target;
    if (target) open.href = 'https://www.instagram.com/stories/' + target.username + '/' + (target.id ? target.id + '/' : '');
    state('error');
  }

  async function lookup(target, focus, idx) {
    request?.abort();
    resetViewer();
    list.replaceChildren();
    stories = [];
    if (!target) return message('Enter an Instagram username, profile URL or a link like instagram.com/stories/name/123/.',null,false);
    const {username:name, id} = target;
    const params = new URLSearchParams({u:name});
    if (id) params.set('id',id);
    history.replaceState({},'',location.pathname + '?' + params);
    username = name;
    const active = new AbortController();
    request = active;
    state('loading');
    try {
      const response = await API.getStories(name,id,active.signal);
      if (active.signal.aborted) return;
      stories = (response.stories || []).filter(s => /^\d+$/.test(s.id) &&
        s.url === `/api/stories/${name}/media/${s.id}` && (!id || id === s.id));
      if (!stories.length) {
        return message(response.message || 'No active public Stories found.',target,
          !response.isPrivate && !response.isRestricted);
      }
      el('stories-profile-username').textContent = '@' + name;
      el('stories-count').textContent = stories.length + (stories.length === 1 ? ' Story' : ' Stories');
      renderCards();
      state('result');
      const index = id || focus ? stories.findIndex(s => s.id === (id || focus)) : idx;
      if (Number.isInteger(index) && stories[index]) show(index);
    } catch (err) {
      if (!active.signal.aborted) message(err.message || 'Could not check this account. Please retry.',target,true);
    }
  }

  function start() {
    const target = instagramStoryTarget(input.value);
    if (target && !target.id) input.value = '@' + target.username;
    lookup(target);
  }
  submit.addEventListener('click',start);
  retry.addEventListener('click',start);
  input.addEventListener('keydown',event => { if (event.key === 'Enter' && !submit.disabled) start(); });
  input.addEventListener('input',() => {
    request?.abort();
    stories = [];
    list.replaceChildren();
    state('initial');
    if (location.search) history.replaceState({},'',location.pathname);
  });

  function renderCards() {
    for (const [index,story] of stories.entries()) {
      const card = document.createElement('article');
      card.className = 'story-card';
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'story-thumb';
      view.setAttribute('aria-label','View Story ' + (index + 1));
      const badge = document.createElement('span');
      badge.textContent = (story.isVideo ? '▶ Video' : 'Photo') + ' · ' + (index + 1);
      if (story.thumbnailUrl) {
        const thumb = document.createElement('img');
        thumb.loading = 'lazy';
        thumb.alt = '';
        thumb.onerror = () => { thumb.hidden = true; };
        thumb.src = story.url + '?preview=1';
        view.append(thumb);
      }
      view.append(badge);
      view.addEventListener('click',() => show(index));
      const download = document.createElement('a');
      download.className = 'story-save';
      download.textContent = 'Download ↓';
      download.href = story.url + '?download=1';
      download.target = 'story-transfer';
      download.setAttribute('aria-label','Download Story ' + (index + 1));
      card.append(view,download);
      list.append(card);
    }
  }

  function clearMedia() {
    renderId++;
    clearTimeout(timer);
    image.onload = image.onerror = null;
    video.ontimeupdate = video.onended = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    image.removeAttribute('src');
    image.classList.add('hidden');
    video.classList.add('hidden');
    save.removeAttribute('href');
  }

  function resetViewer() {
    if (!viewer.open) return;
    clearMedia();
    viewer.close();
    document.body.style.overflow = '';
  }

  function show(index) {
    const story = stories[index];
    if (!story) return resetViewer();
    clearMedia();
    const version = renderId;
    current = index;
    if (!viewer.open) viewer.showModal();
    document.body.style.overflow = 'hidden';
    el('sv-username').textContent = '@' + username;
    el('sv-time').textContent = story.timestamp ? formatDate(story.timestamp) : '';
    el('sv-prev').disabled = current === 0;
    el('sv-next').textContent = current === stories.length - 1 ? 'Done' : 'Next';
    const bar = el('story-progress-bar');
    bar.replaceChildren();
    let active;
    stories.forEach((_,i) => {
      const segment = document.createElement('div');
      segment.className = 'story-progress-segment';
      const fill = document.createElement('div');
      fill.className = 'story-progress-fill' + (i < index ? ' done' : '');
      if (i === index) active = fill;
      segment.append(fill);
      bar.append(segment);
    });
    const notice = el('story-media-error');
    notice.hidden = true;
    save.href = story.url + '?download=1';
    const fail = () => {
      if (version !== renderId) return;
      clearTimeout(timer);
      notice.hidden = false;
    };
    const next = () => { if (version === renderId) show(index + 1); };
    if (story.isVideo) {
      video.classList.remove('hidden');
      video.onerror = fail;
      video.ontimeupdate = () => { if (video.duration) active.style.width = (100*video.currentTime/video.duration) + '%'; };
      video.onended = next;
      video.src = story.url;
      video.play().catch(() => {}); // Mobile users can start playback with the native controls.
    } else {
      image.classList.remove('hidden');
      image.onerror = fail;
      image.onload = () => {
        if (version !== renderId) return;
        active.style.transition = 'width 6s linear';
        active.style.width = '100%';
        timer = setTimeout(next,6000);
      };
      image.src = story.url;
    }
  }

  el('story-transfer').addEventListener('load',event => {
    const doc = event.currentTarget.contentDocument;
    if (!doc || doc.URL === 'about:blank') return;
    if (viewer.open) el('story-media-error').hidden = false;
    else showToast('Download failed. Refresh the Stories and try again.','error');
  });
  el('sv-prev').addEventListener('click',() => { if (current > 0) show(current-1); });
  el('sv-next').addEventListener('click',() => show(current+1));
  el('sv-close').addEventListener('click',resetViewer);
  viewer.addEventListener('cancel',event => {event.preventDefault(); resetViewer();});
  viewer.addEventListener('keydown',event => {
    if (event.target === video) return;
    if (event.key === 'ArrowLeft') el('sv-prev').click();
    if (event.key === 'ArrowRight') el('sv-next').click();
  });

  state('initial');
  const params = new URLSearchParams(location.search);
  const raw = params.get('u') || params.get('url');
  if (raw) {
    const target = instagramStoryTarget(raw);
    const id = params.get('id');
    if (id && (!/^\d{1,30}$/.test(id) || !target)) return message('Invalid Story link.',null,false);
    if (id) target.id = id;
    input.value = target?.id ? `https://www.instagram.com/stories/${target.username}/${target.id}/` : raw;
    lookup(target,params.get('focus'),params.has('idx') ? Number(params.get('idx')) : null);
  }
});
