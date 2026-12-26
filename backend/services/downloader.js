const axios = require('axios');
const http = require('http');
const https = require('https');

const httpAgent = new http.Agent({
  keepAlive: true,
  insecureHTTPParser: true,
});

const httpsAgent = new https.Agent({
  keepAlive: true,
  insecureHTTPParser: true,
  rejectUnauthorized: false,
});

/**
 * Stream a media file from Instagram / Facebook / TikTok CDN as a proxy download
 * Provides full stream range support and correct headers for mobile/desktop video+audio playback
 */
async function proxyDownload(res, mediaUrl, filename, reqHeaders = {}) {
  const referer = (mediaUrl.includes('fbcdn') || mediaUrl.includes('facebook') || mediaUrl.includes('fbsbx'))
    ? 'https://www.facebook.com/'
    : (mediaUrl.includes('tiktok') ? 'https://www.tiktok.com/' : 'https://www.instagram.com/');

  // Clean filename
  const cleanBase = (filename || `mediavault_${Date.now()}`)
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, '_')
    .replace(/\.(mp4|jpg|jpeg|png|mp3)$/i, '');
  const isVideo = mediaUrl.includes('.mp4') || !mediaUrl.includes('.jpg');
  const ext = isVideo ? '.mp4' : '.jpg';
  const safeFilename = `${cleanBase}${ext}`;

  // Strictly alphanumeric + underscore + hyphen for ASCII fallback (100% header-safe)
  let asciiBase = cleanBase.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').trim();
  if (!asciiBase || asciiBase === '_') asciiBase = `mediavault_${Date.now()}`;
  const asciiFilename = `${asciiBase}${ext}`;
  // In RFC 5987/6266, single quotes and parentheses must be percent-encoded in filename*=
  const encodedFilename = encodeURIComponent(safeFilename).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

  function setSafeContentDisposition(targetRes) {
    try {
      targetRes.setHeader('Content-Disposition', `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`);
    } catch (_) {
      try {
        targetRes.setHeader('Content-Disposition', `attachment; filename="media_${Date.now()}${ext}"`);
      } catch (_) {}
    }
  }

  const forwardHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Referer': referer,
    'Accept': '*/*',
    'Accept-Encoding': 'identity',
  };

  if (reqHeaders && reqHeaders.range) {
    forwardHeaders['Range'] = reqHeaders.range;
  }

  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const response = await axios({
      signal: controller.signal,
      method: 'GET',
      url: mediaUrl,
      responseType: 'stream',
      timeout: 60000,
      headers: forwardHeaders,
      httpAgent,
      httpsAgent,
      maxRedirects: 5,
    });

    const contentType = response.headers['content-type'] || (isVideo ? 'video/mp4' : 'image/jpeg');

    setSafeContentDisposition(res);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Type');
    // Prevent Nginx from buffering the entire media file before delivering to client
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }
    if (response.headers['content-range']) {
      res.setHeader('Content-Range', response.headers['content-range']);
      res.status(206);
    }

    response.data.pipe(res);

    response.data.on('error', (err) => {
      console.error('[Downloader] Stream error:', err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Download stream failed' });
      }
    });

  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.response) {
      error.response.data?.destroy?.();
      if (error.response.status === 416 && error.response.headers['content-range']) {
        res.setHeader('Content-Range', error.response.headers['content-range']);
      }
      return res.status(error.response.status).json({ error: 'Media source rejected the request' });
    }
    console.error('[Downloader] Primary axios download error:', error.message, '- attempting native https fallback');

    // Resilient fallback using native https/http module with insecureHTTPParser
    try {
      const client = mediaUrl.startsWith('https') ? https : http;
      const parsedUrl = new URL(mediaUrl);

      const req = client.get(parsedUrl, {
        signal: controller.signal,
        agent: mediaUrl.startsWith('https') ? httpsAgent : httpAgent,
        headers: forwardHeaders,
        insecureHTTPParser: true,
      }, (streamRes) => {
        // Handle redirects
        if (streamRes.statusCode >= 300 && streamRes.statusCode < 400 && streamRes.headers.location) {
          return proxyDownload(res, streamRes.headers.location, filename, reqHeaders);
        }

        if (streamRes.statusCode >= 400) {
          if (!res.headersSent) {
            return res.status(streamRes.statusCode).json({ error: 'Media source returned error ' + streamRes.statusCode });
          }
          return;
        }

        const contentType = streamRes.headers['content-type'] || (isVideo ? 'video/mp4' : 'image/jpeg');
        setSafeContentDisposition(res);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Type');
        // Prevent Nginx from buffering the entire media file before delivering to client
        res.setHeader('X-Accel-Buffering', 'no');
        res.setHeader('Cache-Control', 'no-cache, no-transform');

        if (streamRes.headers['content-length']) {
          res.setHeader('Content-Length', streamRes.headers['content-length']);
        }
        if (streamRes.headers['content-range']) {
          res.setHeader('Content-Range', streamRes.headers['content-range']);
          res.status(206);
        }

        streamRes.pipe(res);
      });

      req.on('error', (fallbackErr) => {
        if (controller.signal.aborted) return;
        console.error('[Downloader] Native fallback error:', fallbackErr.message);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to download media. The URL may have expired or is private.' });
        }
      });
    } catch (fallbackEx) {
      console.error('[Downloader] Fallback exception:', fallbackEx.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to download media.' });
      }
    }
  }
}

/**
 * Fetch media URL info (size, type) without downloading
 */
async function getMediaInfo(mediaUrl) {
  try {
    const response = await axios.head(mediaUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
      },
      httpAgent,
      httpsAgent,
      maxRedirects: 5,
    });

    return {
      contentType: response.headers['content-type'],
      contentLength: response.headers['content-length'],
      isVideo: response.headers['content-type']?.includes('video'),
    };
  } catch (error) {
    return { contentType: null, contentLength: null, isVideo: false };
  }
}

module.exports = { proxyDownload, getMediaInfo };
