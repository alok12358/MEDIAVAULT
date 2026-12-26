// Use a complete source file when possible. Separate tracks still need processing.
function facebookVideoLinks(formats, pageUrl) {
  const links = [];
  const video = formats.filter(f => f?.url && f.vcodec !== 'none');
  const direct = video.filter(f => {
    if (f.acodec === 'none' || (f.ext && f.ext !== 'mp4')) return false;
    try {
      const url = new URL(f.url);
      return url.protocol === 'https:' && /(^|\.)(fbcdn\.net|fbsbx\.com|akamaihd\.net)$/i.test(url.hostname)
        && !/m3u8|dash/i.test(f.protocol || '') && !/\.(m3u8|mpd)$/i.test(url.pathname);
    } catch { return false; }
  });
  for (const f of direct.sort((a,b) => (b.height || 0) - (a.height || 0))) {
    const quality = Number(f.height) > 0 ? Number(f.height) + 'p'
      : f.format_id === 'hd' ? 'HD' : f.format_id === 'sd' ? 'SD' : 'Video';
    if (links.some(link => link.url === f.url || link.quality === quality)) continue;
    links.push({ label: quality === 'Video' ? quality : quality + ' video',
      url: f.url, quality, resolution: quality, type: 'video', isDirect: true,
      note: 'Download without conversion' });
  }
  if (!links.length || video.some(f => !direct.includes(f) && f.height > (direct[0]?.height || 0))) {
    links.push({ label: 'Best available video', quality: 'best', resolution: 'Source',
      url: '/api/facebook/download?' + new URLSearchParams({ url: pageUrl, formatId: 'best', type: 'video' }),
      type: 'video', isDirect: false, note: 'Combining tracks may take longer' });
  }
  return links;
}

module.exports = { facebookVideoLinks };
