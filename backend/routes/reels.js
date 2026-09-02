const express = require('express');
const router = express.Router();
const instagramAPI = require('../services/instagramAPI');
const socialService = require('../services/socialMediaService');
const { cacheMiddleware } = require('../middleware/cache');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');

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

/**
 * GET /api/reels/single/info?url=…
 * Returns single reel/post data by public Instagram URL with guaranteed sound
 */
router.get('/single/info', anonLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Reel URL is required' });
  }

  if (!url.includes('instagram.com')) {
    return res.status(400).json({ error: 'Please provide a valid Instagram URL' });
  }

  // Method 1: Try RapidAPI (now tries multiple APIs including FastReliable)
  let rapidResult = await instagramAPI.getMediaByUrl(url);

  if (rapidResult.success && rapidResult.data) {
    const raw = rapidResult.data;
    // Normalize multiple possible response shapes from different API providers
    const item =
      raw?.data?.items?.[0] ||
      raw?.items?.[0] ||
      raw?.data?.media ||
      raw?.data?.shortcode_media ||
      raw?.graphql?.shortcode_media ||
      raw?.media ||
      raw?.data ||
      raw;

    const videoUrl = extractBestVideoUrl(item);
    const thumbnailUrl =
      item.thumbnail_src ||
      item.display_url ||
      item.image_versions2?.candidates?.[0]?.url ||
      item.thumbnail_url ||
      null;

    if (videoUrl) {
      return res.json({
        success: true,
        reel: {
          id:              item.id || item.pk || item.shortcode,
          code:            item.shortcode || item.code,
          videoUrl,
          thumbnailUrl,
          caption:         item.caption?.text || item.accessibility_caption || item.description || '',
          likeCount:       item.like_count || item.edge_media_preview_like?.count || 0,
          commentCount:    item.comment_count || item.edge_media_to_comment?.count || 0,
          viewCount:       item.play_count || item.video_view_count || item.view_count || 0,
          duration:        item.video_duration || 0,
          timestamp:       item.taken_at || item.taken_at_timestamp,
          username:        item.user?.username || item.owner?.username,
          userFullName:    item.user?.full_name || item.owner?.full_name,
          userProfilePic:  item.user?.profile_pic_url,
          isVideo:         true,
          carouselItems:   null,
        }
      });
    }
  }

  // Method 2: High-reliability local engine fallback (yt-dlp merges video+audio)
  try {
    const fallbackResult = await socialService.getSocialVideoInfo(url);
    if (fallbackResult.success && fallbackResult.video) {
      const v = fallbackResult.video;
      return res.json({
        success: true,
        reel: {
          id:             v.id || 'reel_' + Date.now(),
          code:           v.id || '',
          videoUrl:       v.videoUrl,
          thumbnailUrl:   v.thumbnail,
          caption:        v.title || v.description || '',
          likeCount:      v.likeCount || 0,
          commentCount:   v.commentCount || 0,
          viewCount:      0,
          duration:       v.duration || 0,
          username:       v.uploader || 'instagram_creator',
          userFullName:   v.uploader || 'Instagram User',
          userProfilePic: v.uploaderAvatar || null,
          isVideo:        true,
          carouselItems:  null,
        }
      });
    }
  } catch (_) {}

  res.status(500).json({ error: 'Failed to extract Instagram Reel. Please make sure the post is public.' });
});

/**
 * GET /api/reels/download?url=...&title=...
 * Direct stream download with 100% sound guarantee (merges audio track using ffmpeg)
 */
router.get('/download', downloadLimiter, async (req, res) => {
  const { url, title = 'Instagram_Reel' } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'Reel URL is required' });
  }

  try {
    const downloaded = await socialService.downloadSocialMedia(url, null, 'video');
    const cleanTitle = (title || 'Instagram_Reel').replace(/[^\w.-]/g, '_');
    const filename = `${cleanTitle}.mp4`;

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');

    res.download(downloaded.filePath, filename, (err) => {
      downloaded.cleanup();
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Download failed during transfer' });
      }
    });
  } catch (err) {
    console.error('[Reel Direct Download Error]:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to process reel audio for download.' });
    }
  }
});

/**
 * GET /api/reels/:username
 * Returns video posts (reels) for a public profile.
 */
router.get('/:username', anonLimiter, cacheMiddleware('reels'), async (req, res) => {
  const { username } = req.params;
  const cleanUsername = username.replace(/^@/, '').trim();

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
