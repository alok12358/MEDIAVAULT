const express = require('express');
const router  = express.Router();
const ytService = require('../services/youtubeService');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');

/**
 * GET /api/youtube/info?url=…
 */
router.get('/info', anonLimiter, async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'YouTube URL is required' });
  if (!ytService.isYouTubeUrl(url)) return res.status(400).json({ error: 'Please provide a valid YouTube video URL' });

  const result = await ytService.getVideoInfo(url);
  if (!result.success) return res.status(result.code || 500).json({ error: result.error });

  res.json(result);
});

/**
 * GET /api/youtube/download?url=…&formatId=…&type=video|audio&title=…
 */
router.get('/download', downloadLimiter, async (req, res) => {
  const { url, formatId, type = 'video', title = 'YouTube_Media' } = req.query;

  if (!url || !ytService.isYouTubeUrl(url)) {
    return res.status(400).json({ error: 'Valid YouTube URL is required' });
  }

  const isAudio = type === 'audio' || formatId === 'mp3_best';
  const ext = isAudio ? 'mp3' : 'mp4';
  const defaultFallback = isAudio ? 'YouTube_Audio' : 'YouTube_Video';
  const cleanTitle = ytService.sanitizeFilename(title, defaultFallback);
  const filename = `${cleanTitle}.${ext}`;

  try {
    const downloaded = await ytService.downloadToTempFile(url, formatId || null, type);

    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');

    // Use Express built-in res.download for 100% standard Content-Disposition handling
    res.download(downloaded.filePath, filename, (err) => {
      downloaded.cleanup();
      if (err) {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Download failed during transfer' });
        }
      }
    });

  } catch (err) {
    console.error('[YouTube Download] Processing error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to process media for download. Please try again.' });
    }
  }
});

/**
 * GET /api/youtube/thumbnail?videoId=...&quality=maxresdefault|sddefault|hqdefault|mqdefault|default
 * Proxies and downloads YouTube thumbnail with automatic fallback to highest available quality
 */
router.get('/thumbnail', async (req, res) => {
  const { videoId, quality = 'maxresdefault' } = req.query;
  if (!videoId) return res.status(400).json({ error: 'videoId is required' });

  const candidates = [
    `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`,
    `https://img.youtube.com/vi/${videoId}/${quality}.jpg`,
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/default.jpg`,
  ];

  // Remove duplicates
  const uniqueCandidates = [...new Set(candidates)];

  for (const thumbUrl of uniqueCandidates) {
    try {
      const response = await fetch(thumbUrl);
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > 2000) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Content-Disposition', `attachment; filename="thumbnail_${videoId}_${quality}.jpg"`);
          return res.send(Buffer.from(buffer));
        }
      }
    } catch (_) {}
  }

  res.status(404).json({ error: 'Thumbnail not found' });
});

module.exports = router;
