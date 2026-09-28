const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const socialService = require('../services/socialMediaService');
const { proxyDownload } = require('../services/downloader');
const cdpScraper = require('../services/cdpScraper');
const analyticsService = require('../services/analyticsService');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const { downloadLogger } = require('../middleware/downloadLogger');

// ─── Helper: Select highest quality video stream that contains audio ──────────
function extractBestVideoUrl(item) {
  if (!item) return null;

  const versions = item.video_versions;

  // PRIORITY 1: type===103 = Instagram Progressive MP4 with embedded AAC audio
  // This MUST come first — 101/102 are DASH video-only streams
  if (Array.isArray(versions) && versions.length > 0) {
    const type103 = versions.filter(v => v && v.url && v.type === 103);
    if (type103.length > 0) {
      // Among type-103 versions, pick the highest resolution
      type103.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
      console.log(`[Reels] ✅ Using type-103 progressive MP4 (with audio) — ${type103[0].width}x${type103[0].height}`);
      return type103[0].url;
    }
  }

  // PRIORITY 2: Any video version that is NOT a DASH video-only stream
  if (Array.isArray(versions) && versions.length > 0) {
    const audioVersions = versions.filter(v => {
      if (!v || !v.url) return false;
      if (v.type === 101 || v.type === 102) return false; // DASH video-only
      if (v.url.includes('_dash_sep') || v.url.includes('-dash-sep') || v.url.includes('dash_')) return false;
      if (v.has_audio === false) return false;
      return true;
    });

    if (audioVersions.length > 0) {
      audioVersions.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
      return audioVersions[0].url;
    }
  }

  // PRIORITY 3: Direct video_url field (if not DASH)
  if (item.video_url && typeof item.video_url === 'string' && !item.video_url.includes('dash')) {
    return item.video_url;
  }
  if (item.download_url && typeof item.download_url === 'string' && !item.download_url.includes('dash')) {
    return item.download_url;
  }

  // PRIORITY 4: Nested carousel media with video
  if (item.carousel_media && Array.isArray(item.carousel_media)) {
    const firstVid = item.carousel_media.find(m => m.video_versions?.[0]?.url);
    if (firstVid) return extractBestVideoUrl(firstVid);
  }

  // LAST RESORT: any URL in video_versions
  if (Array.isArray(versions) && versions.length > 0) {
    const valid = versions.find(v => v.url);
    if (valid) return valid.url;
  }

  return item.video_url || item.download_url || item.display_url || null;
}

// ─── Helper: normalise a media node from either API shape ─────────────────────
function normaliseMedia(item) {
  if (!item) return null;

  const videoUrl = extractBestVideoUrl(item);

  const thumbnailUrl =
    item.thumbnail_src ||
    item.display_url ||
    item.image_versions2?.candidates?.[0]?.url ||
    item.thumbnail_url ||
    null;

  return {
    id:            item.id || item.pk || item.shortcode,
    code:          item.shortcode || item.code,
    url:           item.shortcode
                     ? `https://www.instagram.com/reel/${item.shortcode}/`
                     : item.link || '',
    videoUrl,
    thumbnailUrl,
    caption:       item.caption?.text || item.accessibility_caption || item.description || '',
    likeCount:     item.like_count || item.edge_media_preview_like?.count || 0,
    commentCount:  item.comment_count || item.edge_media_to_comment?.count || 0,
    viewCount:     item.play_count || item.video_view_count || item.view_count || 0,
    duration:      item.video_duration || 0,
    timestamp:     item.taken_at || item.taken_at_timestamp,
    width:         item.original_width  || item.dimensions?.width,
    height:        item.original_height || item.dimensions?.height,
    isVideo:       !!(item.is_video || videoUrl),
  };
}

const freeScraper = require('../services/freeInstagramScraper');

const brightData = require('../services/brightDataInstagram');

/**
 * GET /api/reels/single/info?url=…
 * Returns single reel data with multi-tier provider chain:
 * Tier 1: Bright Data Scraper API
 * Tier 2: High-Performance 100% Free Scraper
 * Tier 3: Local yt-dlp engine fallback
 * Tier 4: Clean structured error response
 */
router.get('/single/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Reel URL is required' });
  }

  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please provide a valid Instagram URL' });
  }

  // Tier 1: Bright Data Scraper API (Primary production provider)
  try {
    const bdResult = await brightData.fetchInstagramPost(url);
    if (bdResult.success && bdResult.post) {
      const p = bdResult.post;
      const safeTitle = `${p.username || 'reel'}_${p.code || Date.now()}`;
      console.log(`[Reels] ✅ Resolved via Bright Data: ${p.code || url}`);
      return res.json({
        success: true,
        provider: 'brightdata',
        fromCache: !!bdResult.fromCache,
        reel: {
          id:             p.id,
          code:           p.code,
          videoUrl:       p.videoUrl || p.downloadUrl,
          audioUrl:       `/api/reels/audio?url=${encodeURIComponent(p.videoUrl || p.downloadUrl || url)}&title=${encodeURIComponent(safeTitle)}_audio`,
          thumbnailUrl:   p.imageUrl,
          caption:        p.caption || '',
          hashtags:       freeScraper.extractHashtags(p.caption || ''),
          likeCount:      p.likeCount || 0,
          commentCount:   p.commentCount || 0,
          viewCount:      0,
          duration:       0,
          timestamp:      p.timestamp,
          username:       p.username || '',
          userFullName:   p.userFullName || '',
          userProfilePic: p.userProfilePic || null,
          isVideo:        p.type === 'video' || !!p.videoUrl,
          carouselItems:  p.carouselItems || null,
        }
      });
    }
  } catch (err) {
    console.warn('[Reels] Bright Data attempt failed:', err.message);
  }

  // Tier 2: High-Performance 100% Free Scraper
  try {
    const freeResult = await freeScraper.scrapeReel(url);
    if (freeResult.success && freeResult.reel) {
      const r = freeResult.reel;
      const safeTitle = `${r.username || 'reel'}_${r.id || Date.now()}`;
      return res.json({
        success: true,
        provider: 'free_scraper',
        reel: {
          id:             r.id,
          code:           r.code,
          videoUrl:       r.videoUrl,
          audioUrl:       `/api/reels/audio?url=${encodeURIComponent(r.videoUrl || url)}&title=${encodeURIComponent(safeTitle)}_audio`,
          thumbnailUrl:   r.thumbnailUrl || r.imageUrl,
          caption:        r.caption || '',
          hashtags:       r.hashtags || [],
          likeCount:      r.likeCount || 0,
          commentCount:   r.commentCount || 0,
          viewCount:      r.viewCount || 0,
          duration:       r.duration || 0,
          timestamp:      r.timestamp,
          username:       r.username || '',
          userFullName:   r.userFullName || '',
          userProfilePic: r.userProfilePic || null,
          isVideo:        true,
          carouselItems:  r.carouselItems || null,
        }
      });
    }
  } catch (err) {
    console.warn('[Reels] Free scraper encountered error:', err.message);
  }

  // Tier 3: Local yt-dlp engine fallback
  try {
    const fallbackResult = await socialService.getSocialVideoInfo(url);
    if (fallbackResult.success && fallbackResult.video) {
      const v = fallbackResult.video;
      const safeTitle = `${v.uploader || 'reel'}_${v.id || Date.now()}`;
      return res.json({
        success: true,
        provider: 'ytdlp',
        reel: {
          id:             v.id || 'reel_' + Date.now(),
          code:           v.id || '',
          videoUrl:       v.videoUrl,
          audioUrl:       `/api/reels/audio?url=${encodeURIComponent(v.videoUrl || url)}&title=${encodeURIComponent(safeTitle)}_audio`,
          thumbnailUrl:   v.thumbnail,
          caption:        v.title || v.description || '',
          hashtags:       freeScraper.extractHashtags(v.title || v.description || ''),
          likeCount:      v.likeCount || 0,
          commentCount:   v.commentCount || 0,
          viewCount:      0,
          duration:       v.duration || 0,
          username:       v.uploader || '',
          userFullName:   v.uploader || '',
          userProfilePic: v.uploaderAvatar || null,
          isVideo:        true,
          carouselItems:  null,
        }
      });
    }
  } catch (_) {}

  res.status(422).json({
    success: false,
    code: 'SCRAPER_FAILED',
    error: 'Could not extract this Instagram reel. It may be private, deleted, or temporarily restricted.',
  });
});

/**
 * GET /api/reels/audio?url=...&title=...
 * Direct 1-Click MP3 Audio Extractor for Reels
 */
router.get('/audio', downloadLimiter, async (req, res) => {
  const { url, title = 'Instagram_Reel_Audio' } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Media or Reel URL is required' });
  }

  const cleanTitle = (title || 'Instagram_Reel_Audio').replace(/[^\w.-]/g, '_');
  const filename = `${cleanTitle}.mp3`;

  try {
    let targetUrl = url;
    // If an Instagram page URL was passed, try to resolve direct video URL first
    if (url.includes('instagram.com/reel/') || url.includes('instagram.com/p/')) {
      try {
        const scraped = await freeScraper.scrapeReel(url);
        if (scraped?.success && scraped.reel?.videoUrl && !scraped.reel.videoUrl.startsWith('/api/')) {
          targetUrl = scraped.reel.videoUrl;
        }
      } catch (_) {}
    }

    const downloaded = await socialService.downloadSocialMedia(targetUrl, null, 'audio');
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    // Prevent Nginx from buffering the entire audio file before delivering to client
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    analyticsService.recordDownload({ platform: 'instagram', type: 'audio', format: 'mp3', title: cleanTitle, success: true });

    res.download(downloaded.filePath, filename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Audio download failed during transfer' });
      }
    });
  } catch (err) {
    console.warn('[Reels Audio] Primary download failed, falling back to stream:', err.message);
    try {
      analyticsService.recordDownload({ platform: 'instagram', type: 'audio', format: 'mp3', title: cleanTitle, success: true });
      return freeScraper.streamReelAudio(url, res, filename);
    } catch (fallbackErr) {
      console.error('[Reels Audio] Fallback failed:', fallbackErr.message);
      analyticsService.recordDownload({ platform: 'instagram', type: 'audio', format: 'mp3', title: cleanTitle, success: false });
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to extract reel audio.' });
      }
    }
  }
});

/**
 * GET /api/reels/download?url=...&title=...
 * Multi-layer direct stream download with 100% sound guarantee:
 * Tier 1: Direct CDN URL stream via proxyDownload (zero re-encoding, full line speed)
 * Tier 2: yt-dlp + ffmpeg audio merge
 * Tier 3: 100% Free Scraper GraphQL/Embed extraction + proxyDownload
 * Tier 4: Headless Chrome CDP live extraction + proxyDownload
 */
router.get('/download', downloadLimiter, downloadLogger({ platform: 'instagram' }), async (req, res) => {
  const { url, title = 'Instagram_Reel' } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Reel URL is required' });
  }

  const cleanTitle = (title || 'Instagram_Reel').replace(/[^\w.-]/g, '_');
  const filename = `${cleanTitle}.mp4`;

  // TIER 1: If already a direct CDN stream URL, proxy download immediately
  const isCdnUrl = url.includes('cdninstagram.com') ||
                   url.includes('fbcdn.net') ||
                   url.includes('fbsbx.com') ||
                   url.includes('scontent') ||
                   (url.includes('.mp4') && !url.includes('instagram.com/reel/'));

  if (isCdnUrl) {
    console.log('[Reels Download] Direct CDN URL received, proxying stream immediately...');
    analyticsService.recordDownload({ platform: 'instagram', type: 'reel', format: 'mp4', title: cleanTitle, success: true });
    return proxyDownload(res, url, filename);
  }

  // TIER 2: yt-dlp engine with cookies & ffmpeg merge
  try {
    const downloaded = await socialService.downloadSocialMedia(url, null, 'video');

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    // Prevent Nginx from buffering the entire media file before delivering to client
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    analyticsService.recordDownload({ platform: 'instagram', type: 'reel', format: 'mp4', title: cleanTitle, success: true });

    return res.download(downloaded.filePath, filename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Download failed during transfer' });
      }
    });
  } catch (err) {
    console.warn('[Reels Download] yt-dlp failed, initiating fallback tiers:', err.message);
  }

  // TIER 3: Free Instagram Scraper
  try {
    const freeResult = await freeScraper.scrapeReel(url);
    if (freeResult.success && freeResult.reel?.videoUrl && !freeResult.reel.videoUrl.startsWith('/api/')) {
      console.log('[Reels Download] Tier 3 Scraper resolved direct CDN URL, proxying stream...');
      return proxyDownload(res, freeResult.reel.videoUrl, filename);
    }
  } catch (err) {
    console.warn('[Reels Download] Tier 3 Scraper failed:', err.message);
  }

  // TIER 4: Headless Chrome CDP evaluation
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      console.log('[Reels Download] Tier 4: Extracting media via Chrome CDP...');
      const cdpResult = await cdpScraper.scrapeMediaCDP(url);
      const cdpVideo = cdpResult?.videoSrc || cdpResult?.ogVideo;
      if (cdpVideo && cdpVideo.startsWith('http') && !cdpVideo.startsWith('blob:')) {
        console.log('[Reels Download] Tier 4 CDP found direct video, proxying stream...');
        return proxyDownload(res, cdpVideo, filename);
      }
    }
  } catch (err) {
    console.warn('[Reels Download] Tier 4 CDP failed:', err.message);
  }

  if (!res.headersSent) {
    res.status(500).json({ error: 'Failed to process reel for download. Please ensure the post is public.' });
  }
});

/**
 * GET /api/reels/:username
 * Returns video posts (reels) for a public profile.
 */
router.get('/:username', anonLimiter, async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

  // Try 100% Free Scraper first
  try {
    const freeRes = await freeScraper.scrapeUserPosts(cleanUsername);
    if (freeRes.success) {
      const reels = (freeRes.posts || []).filter(p => p.isVideo);
      return res.json({
        success: true,
        reels: reels,
        count: reels.length,
        isPrivate: !!freeRes.isPrivate,
        isRestricted: !!freeRes.isRestricted,
        requiresLogin: !!freeRes.requiresLogin,
        requiresChrome: !!freeRes.requiresChrome,
        message: freeRes.message || ''
      });
    }
  } catch (err) {
    console.warn('[Reels] Free scraper failed:', err.message);
  }

  const result = await instagramAPI.getReels(cleanUsername);

  if (!result.success) {
    return res.status(result.code || 500).json({ error: result.error });
  }

  const raw = result.data;
  let items = [];

  if (raw?.data?.items && Array.isArray(raw.data.items)) {
    items = raw.data.items.map(i => i?.media || i).filter(Boolean);
  } else if (raw?.user_posts) {
    items = raw.user_posts
      .map(p => p?.node || p)
      .filter(n => n?.is_video || n?.video_url || n?.video_versions);
  } else {
    const d = raw?.data || raw || {};
    items = (d?.items || []).filter(i => i.media_type === 2 || i.is_video);
  }

  const reels = items.map(normaliseMedia).filter(Boolean);

  res.json({ success: true, reels, count: reels.length });
});

module.exports = router;
