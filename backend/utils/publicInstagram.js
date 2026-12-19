const { isAllowedHost } = require('./security');
const usernameOK = name => /^[a-zA-Z0-9._]{1,30}$/.test(name);
function enabled(feature, env = process.env) {
  const key = env.RAPIDAPI_KEY?.trim();
  return env['INSTAGRAM_PUBLIC_' + feature + '_ENABLED'] !== 'false' &&
    !!key && !/^your_rapidapi_key_here$/i.test(key);
}
function publicUser(result, name) {
  const user = result?.data?.user_data;
  return result?.success && user?.is_private === false && !user.is_restricted &&
    String(user.username || '').toLowerCase() === name.toLowerCase();
}
function mediaUrl(url) {
  return typeof url === 'string' && url.startsWith('https://') &&
    isAllowedHost(url, ['cdninstagram.com','fbcdn.net','fbsbx.com','instagram.com']) ? new URL(url).href : '';
}
function items(raw, keys) {
  if (!raw || raw.success === false || raw.status === 'fail' || raw.requiresLogin || raw.is_private || raw.is_restricted) return null;
  if (Array.isArray(raw)) return raw;
  for (const k of keys) if (Array.isArray(raw[k])) return raw[k];
  return raw.data ? items(raw.data,keys) : null;
}
function stories(raw) {
  const list = items(raw,['items','stories','reels']);
  if (!list) return null;
  const result = list.flatMap(x => Array.isArray(x?.items) ? x.items : [x]).map(x => {
    const m = x?.media || x;
    if (!m || m.is_private || m.user?.is_private || m.is_restricted) return null;
    const video = mediaUrl(m.video_versions?.[0]?.url || m.video_url || m.videoUrl);
    const image = mediaUrl(m.image_versions2?.candidates?.[0]?.url || m.display_url || m.thumbnailUrl);
    const isVideo = !!video || m.is_video || m.isVideo || m.media_type === 2 || m.type === 'video';
    const url = video || mediaUrl(m.url) || (!isVideo && image);
    if (!url) return null;
    return {id:String(m.id || m.pk || ''),url,thumbnailUrl:image || (!isVideo ? url : ''),isVideo:!!isVideo,
      type:isVideo?'video':'image',timestamp:m.taken_at,duration:m.video_duration || null};
  }).filter(Boolean);
  return list.length && !result.length ? null : result;
}
module.exports = { usernameOK, enabled, publicUser, mediaUrl, items, stories };
