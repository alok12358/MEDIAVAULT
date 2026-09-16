const express = require('express');
const router = express.Router();
const ytService = require('../services/youtubeService');
const { anonLimiter } = require('../middleware/rateLimit');
const { isSafeUrl } = require('../utils/security');

/**
 * GET /api/youtube/tools/tags?url=...
 * Extracts creator tags from a public YouTube video
 */
router.get('/tags', anonLimiter, async (req, res) => {
  const { url } = req.query;
  if (!url) {
    return res.status(400).json({ error: 'Valid YouTube URL is required' });
  }

  const cleanUrl = ytService.canonicalizeYouTubeUrl(url);
  if (!isSafeUrl(cleanUrl) || !ytService.isYouTubeUrl(cleanUrl)) {
    return res.status(400).json({ error: 'Please provide a valid YouTube video URL' });
  }

  try {
    const meta = await ytService.getFullVideoMetadata(cleanUrl);
    if (!meta || !meta.success) {
      return res.status(meta?.code || 404).json({
        error: meta?.error || 'Could not extract tags for this video. Please verify the link is public.',
      });
    }

    const tags = Array.isArray(meta.tags) ? meta.tags : [];
    res.json({
      success: true,
      videoId: meta.id,
      title: meta.title || 'YouTube Video',
      channel: meta.channel || 'Creator',
      channelUrl: meta.channelUrl || '',
      thumbnail: meta.thumbnail || '',
      tags,
      count: tags.length,
      message: tags.length === 0 ? 'No tags were found for this video.' : undefined,
    });
  } catch (err) {
    console.error('[YouTube Tools / Tags] Error:', err.message);
    res.status(500).json({ error: 'Failed to extract tags. Please try again later.' });
  }
});

/**
 * GET /api/youtube/tools/metadata?url=...
 * Extracts verified public video metadata
 */
router.get('/metadata', anonLimiter, async (req, res) => {
  const { url } = req.query;
  if (!url) {
    return res.status(400).json({ error: 'Valid YouTube URL is required' });
  }

  const cleanUrl = ytService.canonicalizeYouTubeUrl(url);
  if (!isSafeUrl(cleanUrl) || !ytService.isYouTubeUrl(cleanUrl)) {
    return res.status(400).json({ error: 'Please provide a valid YouTube video URL' });
  }

  try {
    const meta = await ytService.getFullVideoMetadata(cleanUrl);
    if (!meta || !meta.success) {
      return res.status(meta?.code || 404).json({
        error: meta?.error || 'Could not retrieve metadata for this video.',
      });
    }

    res.json({
      success: true,
      metadata: {
        videoId: meta.id,
        title: meta.title || 'Not available',
        channel: meta.channel || 'Not available',
        channelId: meta.channelId || 'Not available',
        channelUrl: meta.channelUrl || 'Not available',
        description: meta.fullDescription || meta.description || 'Not available',
        uploadDate: meta.uploadDate || 'Not available',
        duration: meta.duration || 0,
        durationFormatted: meta.durationFormatted || 'Not available',
        viewCount: meta.viewCount !== undefined && meta.viewCount !== null ? meta.viewCount : 'Not available',
        likeCount: meta.likeCount !== undefined && meta.likeCount !== null ? meta.likeCount : 'Not available',
        categories: Array.isArray(meta.categories) && meta.categories.length > 0 ? meta.categories : ['Not available'],
        tags: Array.isArray(meta.tags) ? meta.tags : [],
        thumbnail: meta.thumbnail || '',
        webpageUrl: meta.webpageUrl || cleanUrl,
        qualities: Array.isArray(meta.qualities) ? meta.qualities.map(q => ({ formatId: q.formatId, label: q.label, type: q.type })) : [],
      },
    });
  } catch (err) {
    console.error('[YouTube Tools / Metadata] Error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve metadata. Please try again later.' });
  }
});

/**
 * GET /api/youtube/tools/channel-id?query=...
 * Resolves canonical 24-character YouTube Channel ID (UC...)
 */
router.get('/channel-id', anonLimiter, async (req, res) => {
  const { query } = req.query;
  if (!query || typeof query !== 'string' || !query.trim()) {
    return res.status(400).json({ error: 'Please provide a YouTube channel handle, channel link, or video URL' });
  }

  try {
    const result = await ytService.resolveChannelId(query.trim());
    if (!result || !result.success) {
      return res.status(404).json({
        error: result?.error || 'Could not resolve channel ID for the provided link.',
      });
    }

    res.json({
      success: true,
      channelId: result.channelId,
      channelUrl: result.channelUrl,
      handle: result.handle || null,
      channelTitle: result.channelTitle || null,
    });
  } catch (err) {
    console.error('[YouTube Tools / Channel ID] Error:', err.message);
    res.status(500).json({ error: 'Failed to resolve channel ID. Please check the URL and try again.' });
  }
});

/**
 * GET /api/youtube/tools/suggest?q=...
 * Fetches real-time YouTube search suggestions using public suggest query endpoint
 */
router.get('/suggest', anonLimiter, async (req, res) => {
  const { q } = req.query;
  if (!q || typeof q !== 'string' || !q.trim()) {
    return res.status(400).json({ error: 'Search keyword is required' });
  }

  const query = q.trim().substring(0, 100);

  try {
    const suggestUrl = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(query)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const response = await fetch(suggestUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return res.status(502).json({ error: 'YouTube suggestions service unavailable' });
    }

    const data = await response.json();
    const suggestions = Array.isArray(data?.[1]) ? data[1] : [];

    res.json({
      success: true,
      query,
      suggestions,
      count: suggestions.length,
    });
  } catch (err) {
    console.error('[YouTube Tools / Suggest] Error:', err.message);
    res.status(500).json({ error: 'Failed to fetch search suggestions.' });
  }
});

module.exports = router;
