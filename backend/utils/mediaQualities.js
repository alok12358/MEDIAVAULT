// Pure format selection: only report resolutions observed in upstream metadata.
function availableVideoFormats(formats) {
  const valid = (Array.isArray(formats) ? formats : []).filter(f =>
    f && typeof f.format_id === 'string' && /^[a-zA-Z0-9_-]+$/.test(f.format_id) &&
    f.vcodec && f.vcodec !== 'none' && Number.isInteger(f.height) && f.height > 0
  );
  const hasSeparateAudio = formats?.some?.(f => f && f.acodec && f.acodec !== 'none' && f.vcodec === 'none');
  const byHeight = new Map();
  for (const f of valid) {
    const progressive = Boolean(f.acodec && f.acodec !== 'none');
    if (!progressive && !hasSeparateAudio) continue;
    const existing = byHeight.get(f.height);
    // A compatible MP4 with audio needs no muxing. Otherwise use best bitrate.
    const score = (progressive && f.ext === 'mp4' ? 1e9 : 0) + (f.tbr || 0);
    if (!existing || score > existing.score) byHeight.set(f.height, { f, progressive, score });
  }
  return [...byHeight.values()].sort((a,b) => b.f.height-a.f.height);
}
function is4K(format) {
  return (format.width >= 3840 && format.height >= 2160) ||
    (format.width >= 2160 && format.height >= 3840);
}
function videoLabel(f) {
  return is4K(f) ? '4K UHD' : (f.width && f.width < f.height ? f.width + ' × ' + f.height : f.height + 'p');
}
function hasAudio(formats) {
  return Array.isArray(formats) && formats.some(f => f && f.acodec && f.acodec !== 'none');
}
module.exports = { availableVideoFormats, videoLabel, is4K, hasAudio };
