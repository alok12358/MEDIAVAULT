const axios = require('axios');

/**
 * Stream a media file from Instagram / CDN as a proxy download
 * Provides full stream range support and correct headers for mobile/desktop video+audio playback
 */
async function proxyDownload(res, mediaUrl, filename) {
  try {
    const referer = (mediaUrl.includes('fbcdn') || mediaUrl.includes('facebook') || mediaUrl.includes('fbsbx'))
      ? 'https://www.facebook.com/'
      : (mediaUrl.includes('tiktok') ? 'https://www.tiktok.com/' : 'https://www.instagram.com/');

    const headRes = await axios.head(mediaUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': referer,
        'Accept': '*/*',
      },
      maxRedirects: 5,
    }).catch(() => null);

    const rawContentType = headRes?.headers?.['content-type'] || '';
    const isVideo = rawContentType.includes('video') || mediaUrl.includes('.mp4') || !rawContentType.includes('image');
    const contentType = isVideo ? 'video/mp4' : (rawContentType || 'image/jpeg');
    const ext = isVideo ? '.mp4' : '.jpg';
    
    // Clean filename
    const cleanBase = (filename || `mediavault_${Date.now()}`)
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, '_')
      .replace(/\.(mp4|jpg|jpeg|png)$/i, '');
    const safeFilename = `${cleanBase}${ext}`;

    const response = await axios({
      method: 'GET',
      url: mediaUrl,
      responseType: 'stream',
      timeout: 60000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': referer,
        'Accept': '*/*',
      },
      maxRedirects: 5,
    });

    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Type');

    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    response.data.pipe(res);

    response.data.on('error', (err) => {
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
 */
async function getMediaInfo(mediaUrl) {
  try {
    const response = await axios.head(mediaUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.instagram.com/',
      },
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
