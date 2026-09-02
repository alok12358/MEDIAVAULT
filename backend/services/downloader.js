const axios = require('axios');

/**
 * Stream a media file from Instagram CDN as a proxy download
 * This avoids CORS issues and allows watermark-free direct download
 */
async function proxyDownload(res, mediaUrl, filename) {
  try {
    const response = await axios({
      method: 'GET',
      url: mediaUrl,
      responseType: 'stream',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Referer': 'https://www.instagram.com/',
        'Accept': '*/*',
      },
      maxRedirects: 5,
    });

    const contentType = response.headers['content-type'] || 'application/octet-stream';
    const ext = contentType.includes('video') ? '.mp4' : '.jpg';
    const safeFilename = filename ? `${filename}${ext}` : `instávault_${Date.now()}${ext}`;

    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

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
      res.status(500).json({ error: 'Failed to download media. URL may have expired.' });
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
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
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
