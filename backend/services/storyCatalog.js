// Parse public Stories only. Never treat a profile image or a login page as a Story.
const handles = /^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/i;
const validHandle = name => typeof name === 'string' && handles.test(name) && !name.includes('..') &&
  !/^(accounts|direct|explore|highlights|reel|reels|stories|share|tv|p)$/i.test(name);
const validId = id => typeof id === 'string' && /^\d{1,30}$/.test(id);
const flag = value => [true,1,'1','true'].includes(value);

function blocked(user) {
  if (!user) return null;
  if (flag(user.is_private) || flag(user.isPrivate)) return 'private';
  if (flag(user.is_restricted) || flag(user.isRestricted) || flag(user.is_age_gated) ||
      flag(user.requires_login) || flag(user.requiresLogin) || flag(user.is_besties) ||
      flag(user.is_paid_partnership_restricted) || user.audience === 'besties' ||
      user.audience === 'close_friends' || user.audience === 'subscribers') return 'restricted';
  return null;
}

function mediaUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !/(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}

function seconds(value) {
  if (!value) return 0;
  let n = Number(value);
  if (!Number.isFinite(n)) n = Date.parse(value) / 1000;
  while (n > 1e11) n /= 1000;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function best(versions, video = false) {
  if (!Array.isArray(versions)) return null;
  return versions.filter(v => v && mediaUrl(v.url || v.src) &&
    (!video || !/dash[_-]sep/i.test(v.url || v.src)))
    .sort((a,b) => Number(b.type === 103) - Number(a.type === 103) ||
      (b.width || 0)*(b.height || 0) - (a.width || 0)*(a.height || 0))
    .map(v => mediaUrl(v.url || v.src))[0] || null;
}

function parseItem(item, username, now) {
  const owner = item.user || item.owner;
  if (blocked(item) || blocked(owner) || (owner?.username && owner.username.toLowerCase() !== username)) return null;
  const id = String(item.pk || item.id || item.media_id || '').split('_')[0];
  if (!validId(id)) return null;
  const timestamp = seconds(item.taken_at || item.taken_at_timestamp || item.timestamp || item.device_timestamp);
  const expiresAt = seconds(item.expiring_at || item.expires_at || item.expiresAt) || (timestamp && timestamp + 86400);
  if ((expiresAt && expiresAt <= now) || (timestamp && timestamp + 86400 <= now)) return null;
  const video = best(item.video_versions || item.video_resources, true) || mediaUrl(item.video_url || item.videoUrl);
  const isVideo = !!video || flag(item.is_video) || flag(item.isVideo) || /^(video|2)$/i.test(item.media_type || item.type);
  const image = best(item.image_versions2?.candidates || item.display_resources) ||
    mediaUrl(item.display_url || item.image_url || item.imageUrl);
  const fallback = mediaUrl(item.media_url || item.download_url || item.url);
  const url = isVideo ? video || fallback : image || fallback;
  if (!url || (isVideo && /\.(?:jpg|jpeg|png|webp)$/i.test(new URL(url).pathname))) return null;
  const thumbnail = mediaUrl(item.thumbnail_url || item.thumbnailUrl || item.thumbnail_src) || image || (!isVideo && url) || null;
  return {id, type:isVideo ? 'video' : 'image', isVideo, url, thumbnailUrl:thumbnail,
    timestamp:timestamp || null, expiresAt:expiresAt || null, duration:Number(item.video_duration || item.duration) || null};
}

const messages = {
  private:'This account is private. Only public Stories are supported.',
  restricted:'Instagram has restricted access to these Stories. Open Instagram to check access.',
  empty:'No active public Stories were found. Stories normally disappear after 24 hours.',
  expired:'That Story has expired or is no longer available.',
  missing:'This profile could not be found. Check the username.',
  unavailable:'We could not check this account right now. Try again later or open Instagram.',
  busy:'The Story service is busy. Please try again in a minute.',
  unconfigured:'Public Story lookup is not connected. You can open this Story on Instagram.',
};
function result(status, stories = []) {
  return {success:status === 'ready' || status === 'empty', status, stories, count:stories.length,
    isPrivate:status === 'private', isRestricted:status === 'restricted',
    requiresLogin:['private','restricted'].includes(status), message:messages[status] || ''};
}

function normalize(data, username, now = Math.floor(Date.now()/1000)) {
  const found = new Map();
  let seenList = false, entries = 0, failure;
  function walk(node, depth = 0) {
    if (!node || depth > 8 || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      seenList = true;
      for (const v of node) walk(v, depth + 1);
      return;
    }
    const user = node.user || node.owner;
    if (user?.username && user.username.toLowerCase() !== username) return;
    const guard = blocked(node) || blocked(user);
    if (guard) { if (!depth || !node.media_type) failure = guard; return; }
    if (node.success === false || node.status === 'fail' || node.error) { failure = 'unavailable'; return; }
    if (node.media_type || node.is_video != null || node.video_versions || node.image_versions2 ||
        node.video_url || node.display_url || node.media_url || node.url || node.image_url) {
      entries++;
      const story = parseItem(node, username, now);
      if (story) found.set(story.id,story);
      return;
    }
    for (const key of ['items','stories','data','reels_media','reel','reels','result','edges','node','story']) {
      const child = node[key];
      if (key === 'reels' && child && !Array.isArray(child) && !child.items) {
        for (const [id,reel] of Object.entries(child)) if (validId(id)) walk(reel, depth + 1);
      } else if (child) walk(child, depth + 1);
    }
  }
  walk(data);
  if (failure) return result(failure);
  if (found.size) return result('ready',[...found.values()].sort((a,b) => a.timestamp - b.timestamp));
  return result(!seenList ? 'unavailable' : entries ? 'expired' : 'empty');
}

function createCatalog(fetchStories, clock = Date.now) {
  const cache = new Map(), pending = new Map();
  async function lookup(username) {
    if (!validHandle(username)) throw new Error('Invalid username');
    const name = username.toLowerCase();
    const cached = cache.get(name);
    if (cached && cached.until > clock()) return cached.value;
    if (!pending.has(name)) {
      const task = Promise.resolve().then(() => fetchStories(name)).then(response => {
        const value = response.success ? normalize(response.data,name,Math.floor(clock()/1000))
          : result(response.reason || 'unavailable');
        const ttl = value.count ? 45000 : value.status === 'empty' ? 15000 : 5000;
        const until = Math.min(clock()+ttl, ...value.stories.filter(s => s.expiresAt).map(s => s.expiresAt*1000));
        if (cache.size >= 200) cache.delete(cache.keys().next().value);
        cache.set(name,{value,until});
        return value;
      }).catch(() => result('unavailable')).finally(() => pending.delete(name));
      pending.set(name,task);
    }
    return pending.get(name);
  }
  return lookup;
}

function publicResponse(username, value, requestedId) {
  if (value.status !== 'ready') return value;
  const items = requestedId ? value.stories.filter(s => s.id === requestedId) : value.stories;
  if (!items.length) return result('expired');
  return result('ready', items.map(s => {
    const url = `/api/stories/${username}/media/${s.id}`;
    return {...s, url, thumbnailUrl:s.thumbnailUrl ? url + '?preview=1' : null, downloadUrl:url + '?download=1'};
  }));
}

module.exports = {validHandle, validId, blocked, mediaUrl, normalize, createCatalog, publicResponse};
