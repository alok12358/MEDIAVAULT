const axios = require('axios');
const { PassThrough } = require('stream');
const http = require('http');
const https = require('https');

// Keep-alive agents: reuse TCP connections across CDN requests (faster socket handshake)
const httpAgent  = new http.Agent({ keepAlive: true, maxSockets: 20, timeout: 60000 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 20, timeout: 60000 });

// Simple in-memory cache for CDN URL content-type (avoids repeated HEAD requests)
const urlTypeCache = new Map();

/**
 * Stream a media file from Instagram / CDN as a proxy download
 * - No pre-flight HEAD request (saves a full round-trip)
 * - 512KB stream buffer for fast large-file throughput
 * - Content-type inferred from GET response headers directly
 */
async function proxyDownload(res, mediaUrl, filename) {
  try {
    const response = await axios({
      method: 'GET',
      url: mediaUrl,
      responseType: 'stream',
      timeout: 60000,
      httpAgent,
      httpsAgent,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
        'Accept': '*/*',
        'Connection': 'keep-alive',
      },
      maxRedirects: 5,
    });

    const rawContentType = response.headers['content-type'] || '';
    const isVideo = rawContentType.includes('video') ||
                    mediaUrl.includes('.mp4') ||
                    (!rawContentType.includes('image') && !rawContentType.includes('text'));
    const contentType = isVideo ? 'video/mp4' : (rawContentType || 'image/jpeg');
    const ext = isVideo ? '.mp4' : '.jpg';

    // Clean filename
    const cleanBase = (filename || `mediavault_${Date.now()}`)
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, '_')
      .replace(/\.(mp4|jpg|jpeg|png)$/i, '');
    const safeFilename = `${cleanBase}${ext}`;

    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Type');

    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    // Use a PassThrough with 512KB buffer for high-throughput streaming
    // (setting highWaterMark on axios has no effect; this actually works)
    const passthrough = new PassThrough({ highWaterMark: 512 * 1024 });
    response.data.pipe(passthrough);
    passthrough.pipe(res);

    response.data.on('error', (err) => {
      console.error('[Downloader] Upstream stream error:', err.message);
      passthrough.destroy(err);
    });

    passthrough.on('error', (err) => {
      console.error('[Downloader] Stream error:', err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Download stream failed' });
      }
    });

  } catch (error) {
    console.error('[Downloader] Proxy error:', error.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download media. The URL may have expired or is private.' });
    }
  }
}

/**
 * Fetch media URL info (size, type) without downloading
 * Uses in-memory cache to avoid duplicate HEAD requests for same CDN URLs
 */
async function getMediaInfo(mediaUrl) {
  // Return cached result if available (CDN URLs don't change type)
  if (urlTypeCache.has(mediaUrl)) {
    return urlTypeCache.get(mediaUrl);
  }

  try {
    const response = await axios.head(mediaUrl, {
      timeout: 8000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
      },
      maxRedirects: 5,
    });

    const info = {
      contentType: response.headers['content-type'],
      contentLength: response.headers['content-length'],
      isVideo: response.headers['content-type']?.includes('video'),
    };

    // Cache for 5 minutes (CDN URLs are stable)
    urlTypeCache.set(mediaUrl, info);
    setTimeout(() => urlTypeCache.delete(mediaUrl), 5 * 60 * 1000);

    return info;
  } catch (error) {
    return { contentType: null, contentLength: null, isVideo: false };
  }
}

module.exports = { proxyDownload, getMediaInfo };
