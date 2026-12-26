// All download selectors come from the extractor, never directly from the query.
function isValidGoogleVideoUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
      (u.hostname === 'googlevideo.com' || u.hostname.endsWith('.googlevideo.com'));
  } catch { return false; }
}

function directLength(f) {
  if (!f || f.ext === 'aac' || !isValidGoogleVideoUrl(f.url) || f.fragments || f.manifest_url ||
      (f.protocol && f.protocol !== 'https')) return 0;
  const u = new URL(f.url);
  if (u.pathname !== '/videoplayback') return 0;
  const bytes = Number(u.searchParams.get('clen') || f.filesize);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0;
}

function resolution(f) {
  const w = Number(f.width), h = Number(f.height);
  const pixels = w > 0 && w < h ? w : h;
  return Number.isInteger(pixels) && pixels > 0 ? pixels : Number(/^(\d+)p/.exec(f.format_note)?.[1]);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GB';
}

const hasVideo = f => !!f.vcodec && f.vcodec !== 'none';
const hasAudio = f => !!f.acodec && f.acodec !== 'none';
const aac = f => /^(?:mp4a|aac)/i.test(f.acodec) || f.ext === 'm4a';
const avc = f => /^(?:avc|h264)/i.test(f.vcodec);
const direct = f => Number(directLength(f) > 0);
const original = f => f.language_preference ?? (/original/i.test(f.format_note) ? 10 : 0);
const byAudio = (a, b) => original(b) - original(a) || direct(b) - direct(a) ||
  (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
const byVideo = (a, b) => direct(b) - direct(a) || (b.fps || 0) - (a.fps || 0) ||
  Number(avc(b)) - Number(avc(a)) || Number(hasAudio(b)) - Number(hasAudio(a)) ||
  (b.tbr || 0) - (a.tbr || 0);
const labels = {4320:'4320p 8K', 2160:'2160p 4K', 1440:'1440p 2K', 1080:'1080p Full HD', 720:'720p HD'};

function planFormats(formats, {allowDirect = true, includeVariants = false, metadataOnly = false} = {}) {
  const usable = formats.filter(f => f && !f.has_drm && (metadataOnly || /^https?:\/\//.test(f.url)) &&
    /^[\w][\w.-]*$/.test(String(f.format_id ?? '')) && f.ext !== 'mhtml');
  const audio = usable.filter(f => hasAudio(f) && !hasVideo(f)).sort(byAudio);
  const videos = usable.filter(f => hasVideo(f) && resolution(f) > 0).sort(byVideo);
  const embedded = videos.filter(hasAudio).sort((a,b) => resolution(a) - resolution(b));
  const preferred = audio[0];
  const compatible = audio.find(f => aac(f) && original(f) >= original(preferred) &&
    direct(f) >= direct(preferred)) || preferred;
  const seen = new Set(), plans = [];
  for (const video of videos) {
    const height = resolution(video);
    if (!includeVariants && seen.has(height)) continue;
    const track = hasAudio(video) ? null : (height > 1080 ? preferred : compatible) || embedded[0];
    if (!hasAudio(video) && !track && formats.some(f => f && hasAudio(f))) continue;
    seen.add(height);
    const ext = height > 1080 || (video.ext === 'webm' && !avc(video)) ||
      (!aac(track || video) && hasAudio(track || video)) ? 'mkv' : 'mp4';
    const estimate = f => directLength(f) || Number(f.filesize || f.filesize_approx || 0);
    const bytes = estimate(video) && (!track || estimate(track)) ? estimate(video) + (track ? estimate(track) : 0) : 0;
    const progressive = hasAudio(video) && (video.ext || 'mp4') === ext;
    const rangeEligible = !!(allowDirect && directLength(video) &&
      (progressive || (track && directLength(track))));
    const label = labels[height] || height + 'p';
    const quality = {formatId: height + 'p', label, quality: label, type: 'video', height,
      width: video.width, pixelHeight: video.height, fps: Number(video.fps) || null,
      size: formatBytes(bytes), ext, container: ext, isProgressive: progressive, rangeEligible,
      hasAudio: !!track || hasAudio(video)};
    plans.push({quality, video, audio: track,
      selector: String(video.format_id) + (track ? '+' + track.format_id : '')});
  }
  plans.sort((a, b) => b.quality.height - a.quality.height);
  const source = preferred || embedded[0];
  if (source) {
    const quality = {formatId:'mp3_best', label:'Audio (MP3)', quality:'MP3', type:'audio',
      ext:'mp3', container:'mp3', rangeEligible: !!(allowDirect && directLength(source))};
    plans.push({quality, audio:source, selector:String(source.format_id)});
  }
  return plans;
}

function choosePlan(plans, formatId, type) {
  const id = String(formatId || '').toLowerCase().replace(/_instant$/, '');
  if (type === 'audio' || id === 'mp3_best') return plans.find(p => p.quality.type === 'audio');
  const video = plans.filter(p => p.quality.type === 'video');
  if (!id || id === 'default' || id === 'best') {
    return video.find(p => p.quality.height <= 720) || video.at(-1);
  }
  const tier = ({'4k':'2160p','2k':'1440p','8k':'4320p'})[id] || id;
  return video.find(p => p.quality.formatId === tier || String(p.quality.height) === tier) ||
    video.find(p => p.selector === id || p.videoId === id.replace(/\+bestaudio$/, ''));
}

module.exports = { planFormats, choosePlan, directLength, isValidGoogleVideoUrl };
