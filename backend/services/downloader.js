const axios = require('axios');
const http = require('http');
const https = require('https');
const { pipeline } = require('node:stream/promises');
const { isAllowedHost, sanitizeFilename } = require('../utils/security');

const httpAgent = new http.Agent({ keepAlive: true });
const httpsAgent = new https.Agent({ keepAlive: true });
const CDN_HOSTS = [
  'instagram.com', 'cdninstagram.com', 'fbcdn.net', 'fbsbx.com',
  'tiktokcdn.com', 'tiktokcdn-us.com', 'twimg.com', 'pinimg.com',
  'googlevideo.com', 'ytimg.com', 'akamaized.net', 'akamaihd.net',
  'cloudfront.net', 'byteoversea.com', 'ibytedtos.com', 'rapidapi.com',
  'fb.watch', 'fb.me', 'facebook.com'
];
const MEDIA_TYPES = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac',
  'audio/webm': '.webm', 'audio/ogg': '.ogg', 'image/jpeg': '.jpg',
  'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'image/avif': '.avif'
};

function mediaDetails(contentType, mediaUrl) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (MEDIA_TYPES[mime]) return { mime, ext: MEDIA_TYPES[mime] };
  if (mime && mime !== 'application/octet-stream') return null;
  const ext = new URL(mediaUrl).pathname.toLowerCase().match(/\.(mp4|webm|mov|mp3|m4a|aac|ogg|jpg|jpeg|png|webp|gif|avif)$/)?.[0];
  if (!ext) return { mime: 'application/octet-stream', ext: '.bin' };
  const normalized = ext === '.jpeg' ? '.jpg' : ext;
  return { mime: Object.keys(MEDIA_TYPES).find(key => MEDIA_TYPES[key] === normalized), ext: normalized };
}

async function requestMedia(method, mediaUrl, headers, signal) {
  let url = mediaUrl;
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (!isAllowedHost(url, CDN_HOSTS)) throw new Error('Media host is not permitted');
    const response = await axios({
      method, url, headers, signal, responseType: 'stream',
      timeout: method === 'HEAD' ? 10000 : 60000,
      httpAgent, httpsAgent, maxRedirects: 0, validateStatus: () => true,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      response.data?.destroy();
      if (!response.headers.location) throw new Error('Missing redirect location');
      url = new URL(response.headers.location, url).href;
      continue;
    }
    return { response, url };
  }
  throw new Error('Too many media redirects');
}

async function proxyDownload(res, mediaUrl, filename, reqHeaders = {}) {
  if (!isAllowedHost(mediaUrl, CDN_HOSTS)) {
    return res.status(403).json({ error: 'Media host is not permitted' });
  }
  const controller = new AbortController();
  const onClose = () => controller.abort();
  res.once('close', onClose);
  let response;
  try {
    const hostname = new URL(mediaUrl).hostname;
    const headers = {
      'Referer': /(?:fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(hostname) ? 'https://www.facebook.com/' : 'https://www.instagram.com/',
      'Accept': '*/*', 'Accept-Encoding': 'identity',
    };
    if (typeof reqHeaders.range === 'string' && /^bytes=(?:\d+-\d*|-\d+)$/.test(reqHeaders.range)) headers.Range = reqHeaders.range;
    const result = await requestMedia('GET', mediaUrl, headers, controller.signal);
    response = result.response;
    if (response.status !== 200 && response.status !== 206) {
      response.data.destroy();
      if (response.status === 416 && response.headers['content-range']) res.setHeader('Content-Range', response.headers['content-range']);
      const status = [403, 404, 410, 416, 429].includes(response.status) ? response.status : 502;
      return res.status(status).json({ error: 'Media unavailable. Check the source link and try again.' });
    }
    const details = mediaDetails(response.headers['content-type'], result.url);
    if (!details) {
      response.data.destroy();
      return res.status(502).json({ error: 'The source did not return a media file' });
    }
    const name = sanitizeFilename(filename, 'mediavault_download').replace(/\.(mp4|webm|mov|mp3|m4a|aac|ogg|jpg|jpeg|png|webp|gif|avif|bin)$/i, '') || 'mediavault_download';
    res.attachment(name + details.ext);
    res.setHeader('Content-Type', details.mime);
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Range, Content-Type');
    for (const header of ['content-length', 'content-range', 'accept-ranges']) {
      if (response.headers[header]) res.setHeader(header, response.headers[header]);
    }
    res.status(response.status);
    await pipeline(response.data, res);
  } catch (error) {
    response?.data?.destroy();
    if (!res.headersSent && !res.destroyed) {
      res.status(502).json({ error: 'Media download failed. The link may have expired.' });
    } else if (!res.destroyed) res.destroy();
  } finally {
    res.removeListener('close', onClose);
  }
}

async function getMediaInfo(mediaUrl) {
  try {
    const { response, url } = await requestMedia('HEAD', mediaUrl, { 'Accept-Encoding': 'identity' });
    response.data?.destroy();
    const details = response.status === 200 && mediaDetails(response.headers['content-type'], url);
    if (details) return { contentType: details.mime, contentLength: response.headers['content-length'], isVideo: details.mime.startsWith('video/') };
  } catch (_) {}
  return { contentType: null, contentLength: null, isVideo: false };
}

module.exports = { proxyDownload, getMediaInfo, mediaDetails };
