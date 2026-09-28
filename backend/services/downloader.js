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

  try {
    const response = await axios({
      method: 'GET',
      url: mediaUrl,
      responseType: 'stream',
      timeout: 60000,
      headers: forwardHeaders,
      httpAgent,
      httpsAgent,
      maxRedirects: 5,
    });

    const rawContentType = response.headers['content-type'] || '';
    const cleanCt = rawContentType.toLowerCase().split(';')[0].trim();

    // Strictly reject HTML pages, JSON errors, XML, or plain text
    if (
      cleanCt.includes('text/html') ||
      cleanCt.includes('application/json') ||
      cleanCt.includes('text/plain') ||
      cleanCt.includes('text/xml') ||
      cleanCt.includes('application/xml')
    ) {
      if (!res.headersSent) {
        return res.status(422).json({
          success: false,
          code: 'INVALID_MEDIA_TYPE',
          error: `Upstream media source returned non-media content (${rawContentType || 'unknown'}). Media URL may have expired or is an error page.`,
        });
      }
      return;
    }

    // Check for zero-byte content
    const rawClen = response.headers['content-length'];
    if (rawClen !== undefined && rawClen !== null && parseInt(rawClen, 10) === 0) {
      if (!res.headersSent) {
        return res.status(422).json({
          success: false,
          code: 'ZERO_BYTE_DOWNLOAD',
          error: 'Upstream media source returned 0 bytes.',
        });
      }
      return;
    }

    const contentType = rawContentType || (isVideo ? 'video/mp4' : 'image/jpeg');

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

    // Clean up upstream connection if client disconnects
    res.on('close', () => {
      if (response.data && !response.data.destroyed) {
        response.data.destroy();
      }
    });

    response.data.pipe(res);

    response.data.on('error', (err) => {
      console.error('[Downloader] Stream error:', err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Download stream failed' });
      }
    });

  } catch (error) {
    console.error('[Downloader] Primary axios download error:', error.message, '- attempting native https fallback');

    // Resilient fallback using native https/http module with insecureHTTPParser
    try {
      const client = mediaUrl.startsWith('https') ? https : http;
      const parsedUrl = new URL(mediaUrl);

      const req = client.get(parsedUrl, {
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

        const rawFallbackCt = streamRes.headers['content-type'] || '';
        const cleanFallbackCt = rawFallbackCt.toLowerCase().split(';')[0].trim();

        if (
          cleanFallbackCt.includes('text/html') ||
          cleanFallbackCt.includes('application/json') ||
          cleanFallbackCt.includes('text/plain') ||
          cleanFallbackCt.includes('text/xml') ||
          cleanFallbackCt.includes('application/xml')
        ) {
          if (!res.headersSent) {
            return res.status(422).json({
              success: false,
              code: 'INVALID_MEDIA_TYPE',
              error: `Upstream media source returned non-media content (${rawFallbackCt}).`,
            });
          }
          return;
        }

        const fallbackClen = streamRes.headers['content-length'];
        if (fallbackClen !== undefined && fallbackClen !== null && parseInt(fallbackClen, 10) === 0) {
          if (!res.headersSent) {
            return res.status(422).json({
              success: false,
              code: 'ZERO_BYTE_DOWNLOAD',
              error: 'Upstream media source returned 0 bytes.',
            });
          }
          return;
        }

        const contentType = rawFallbackCt || (isVideo ? 'video/mp4' : 'image/jpeg');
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

        res.on('close', () => {
          if (!streamRes.destroyed) streamRes.destroy();
        });

        streamRes.pipe(res);
      });

      req.on('error', (fallbackErr) => {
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
