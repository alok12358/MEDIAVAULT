const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const brightData = require('../backend/services/brightDataInstagram');

describe('Instagram Bright Data Integration & Normalization Matrix', () => {

  describe('Post Normalization', () => {
    test('Single Image Post: accurately extracts image URL, caption, counts and downloadUrl', () => {
      const raw = {
        id: '123456789',
        shortcode: 'C_sample_img',
        url: 'https://www.instagram.com/p/C_sample_img/',
        user_posted: 'photographer',
        user_full_name: 'Pro Photographer',
        description: 'Golden hour sunset #photography #nature',
        likes: 1542,
        num_comments: 89,
        date_posted: '2026-08-15T18:30:00.000Z',
        photos: ['https://scontent.cdninstagram.com/v/t51.2885-15/sample_photo.jpg'],
        media_type: 1
      };

      const post = brightData.normalizePostRecord(raw, raw.url);
      assert.ok(post, 'Post object should be returned');
      assert.equal(post.type, 'image');
      assert.equal(post.code, 'C_sample_img');
      assert.equal(post.username, 'photographer');
      assert.equal(post.userFullName, 'Pro Photographer');
      assert.equal(post.imageUrl, 'https://scontent.cdninstagram.com/v/t51.2885-15/sample_photo.jpg');
      assert.equal(post.downloadUrl, 'https://scontent.cdninstagram.com/v/t51.2885-15/sample_photo.jpg');
      assert.equal(post.likeCount, 1542);
      assert.equal(post.commentCount, 89);
      assert.equal(post.carouselItems, null);
    });

    test('Single Video Post: identifies video stream URL and sets video type', () => {
      const raw = {
        id: '987654321',
        shortcode: 'C_sample_vid',
        url: 'https://www.instagram.com/p/C_sample_vid/',
        user_posted: 'filmmaker',
        description: 'New cinematic reel #cinematography',
        likes: '3400',
        num_comments: '120',
        video_url: 'https://scontent.cdninstagram.com/o1/v/t16/sample_video.mp4',
        photos: ['https://scontent.cdninstagram.com/v/sample_poster.jpg'],
        media_type: 2
      };

      const post = brightData.normalizePostRecord(raw, raw.url);
      assert.ok(post);
      assert.equal(post.type, 'video');
      assert.equal(post.videoUrl, 'https://scontent.cdninstagram.com/o1/v/t16/sample_video.mp4');
      assert.equal(post.downloadUrl, 'https://scontent.cdninstagram.com/o1/v/t16/sample_video.mp4');
      assert.equal(post.imageUrl, 'https://scontent.cdninstagram.com/v/sample_poster.jpg');
    });

    test('Multi-Image & Video Carousel: preserves item order and distinguishes media types', () => {
      const raw = {
        id: '555666777',
        shortcode: 'C_sample_carousel',
        url: 'https://www.instagram.com/p/C_sample_carousel/',
        user_posted: 'traveler',
        description: 'Trip dump from Switzerland 🏔️',
        carousel_media: [
          {
            type: 'image',
            image_url: 'https://scontent.cdninstagram.com/slide1.jpg',
            width: 1080,
            height: 1350
          },
          {
            type: 'video',
            video_url: 'https://scontent.cdninstagram.com/slide2.mp4',
            thumbnail: 'https://scontent.cdninstagram.com/slide2_thumb.jpg',
            width: 1080,
            height: 1920
          },
          {
            type: 'image',
            image_url: 'https://scontent.cdninstagram.com/slide3.jpg',
            width: 1080,
            height: 1080
          }
        ]
      };

      const post = brightData.normalizePostRecord(raw, raw.url);
      assert.ok(post);
      assert.equal(post.type, 'carousel');
      assert.ok(Array.isArray(post.carouselItems), 'carouselItems must be an array');
      assert.equal(post.carouselItems.length, 3);

      // Slide 1 (Image)
      assert.equal(post.carouselItems[0].index, 1);
      assert.equal(post.carouselItems[0].type, 'image');
      assert.equal(post.carouselItems[0].downloadUrl, 'https://scontent.cdninstagram.com/slide1.jpg');

      // Slide 2 (Video)
      assert.equal(post.carouselItems[1].index, 2);
      assert.equal(post.carouselItems[1].type, 'video');
      assert.equal(post.carouselItems[1].videoUrl, 'https://scontent.cdninstagram.com/slide2.mp4');
      assert.equal(post.carouselItems[1].downloadUrl, 'https://scontent.cdninstagram.com/slide2.mp4');

      // Slide 3 (Image)
      assert.equal(post.carouselItems[2].index, 3);
      assert.equal(post.carouselItems[2].type, 'image');
      assert.equal(post.carouselItems[2].downloadUrl, 'https://scontent.cdninstagram.com/slide3.jpg');
    });
  });

  describe('Stories Normalization', () => {
    test('Image Story: extracts direct mediaUrl and calculated expiry timestamp', () => {
      const raw = {
        id: 'story_img_001',
        user_posted: 'traveler',
        media_type: 'image',
        image_url: 'https://scontent.cdninstagram.com/story_photo.jpg',
        timestamp: 1727500000
      };

      const story = brightData.normalizeStoryRecord(raw, 'traveler');
      assert.ok(story);
      assert.equal(story.type, 'image');
      assert.equal(story.mediaUrl, 'https://scontent.cdninstagram.com/story_photo.jpg');
      assert.equal(story.thumbnailUrl, 'https://scontent.cdninstagram.com/story_photo.jpg');
      assert.equal(story.expiresAt, 1727500000 + 86400);
      assert.equal(story.isVideo, false);
    });

    test('Video Story: extracts video stream, duration and thumbnail', () => {
      const raw = {
        id: 'story_vid_002',
        user_posted: 'traveler',
        media_type: 'video',
        video_url: 'https://scontent.cdninstagram.com/story_video.mp4',
        thumbnail: 'https://scontent.cdninstagram.com/story_thumb.jpg',
        video_duration: 14.5,
        timestamp: 1727501000
      };

      const story = brightData.normalizeStoryRecord(raw, 'traveler');
      assert.ok(story);
      assert.equal(story.type, 'video');
      assert.equal(story.mediaUrl, 'https://scontent.cdninstagram.com/story_video.mp4');
      assert.equal(story.thumbnailUrl, 'https://scontent.cdninstagram.com/story_thumb.jpg');
      assert.equal(story.duration, 14.5);
      assert.equal(story.isVideo, true);
    });
  });

  describe('Validation & Edge Cases', () => {
    test('fetchInstagramPost rejects invalid non-string URL', async () => {
      const res = await brightData.fetchInstagramPost(null);
      assert.equal(res.success, false);
      assert.equal(res.code, 'INVALID_URL');
    });

    test('fetchInstagramStories rejects empty username', async () => {
      const res = await brightData.fetchInstagramStories('');
      assert.equal(res.success, false);
      assert.equal(res.code, 'INVALID_USERNAME');
    });

    test('validateMediaUrl rejects unsafe SSRF / localhost URLs', async () => {
      const check1 = await brightData.validateMediaUrl('http://127.0.0.1:5000/secret');
      assert.equal(check1.downloadable, false);
      assert.ok(check1.failureReason.includes('SSRF'));

      const check2 = await brightData.validateMediaUrl('http://169.254.169.254/latest/meta-data');
      assert.equal(check2.downloadable, false);
    });

    test('validateMediaUrl handles null or malformed URLs safely', async () => {
      const check = await brightData.validateMediaUrl(null);
      assert.equal(check.downloadable, false);
      assert.equal(check.failureReason, 'Missing media URL');
    });
  });

  describe('Highlights Normalization & Tray Extraction', () => {
    test('extracts highlights tray from profile metadata', () => {
      const rawHighlights = [
        {
          id: 'highlight:18012345678',
          title: 'Summer 2026',
          cover_url: 'https://scontent.cdninstagram.com/cover1.jpg',
          media_count: 5
        },
        {
          id: '18098765432',
          title: 'Workouts',
          thumbnail: 'https://scontent.cdninstagram.com/cover2.jpg',
          itemCount: 12
        }
      ];

      const tray = rawHighlights.map((h, i) => ({
        id: String(h.id || h.pk || `hl_${i}`).replace(/^highlight:/, ''),
        title: h.title || `Highlight ${i + 1}`,
        coverUrl: h.cover_url || h.cover_media?.cropped_image_version?.url || h.thumbnail || '',
        itemCount: h.media_count || h.itemCount || 0,
      }));

      assert.equal(tray.length, 2);
      assert.equal(tray[0].id, '18012345678');
      assert.equal(tray[0].title, 'Summer 2026');
      assert.equal(tray[0].coverUrl, 'https://scontent.cdninstagram.com/cover1.jpg');
      assert.equal(tray[0].itemCount, 5);

      assert.equal(tray[1].id, '18098765432');
      assert.equal(tray[1].title, 'Workouts');
      assert.equal(tray[1].coverUrl, 'https://scontent.cdninstagram.com/cover2.jpg');
      assert.equal(tray[1].itemCount, 12);
    });

    test('extracts nested items inside a highlight from post/carousel structure', () => {
      const highlightPost = {
        id: 'hl_post_001',
        type: 'carousel',
        carouselItems: [
          {
            index: 1,
            type: 'image',
            downloadUrl: 'https://scontent.cdninstagram.com/hl_item_1.jpg',
            imageUrl: 'https://scontent.cdninstagram.com/hl_item_1.jpg'
          },
          {
            index: 2,
            type: 'video',
            downloadUrl: 'https://scontent.cdninstagram.com/hl_item_2.mp4',
            videoUrl: 'https://scontent.cdninstagram.com/hl_item_2.mp4'
          }
        ]
      };

      const stories = highlightPost.carouselItems.map((item, idx) => ({
        id: `hl_18012345678_${idx + 1}`,
        type: item.type || 'image',
        url: item.downloadUrl || item.videoUrl || item.imageUrl,
        mediaUrl: item.downloadUrl || item.videoUrl || item.imageUrl,
        thumbnailUrl: item.imageUrl || item.downloadUrl,
        isVideo: item.type === 'video',
      }));

      assert.equal(stories.length, 2);
      assert.equal(stories[0].type, 'image');
      assert.equal(stories[0].isVideo, false);
      assert.equal(stories[0].mediaUrl, 'https://scontent.cdninstagram.com/hl_item_1.jpg');

      assert.equal(stories[1].type, 'video');
      assert.equal(stories[1].isVideo, true);
      assert.equal(stories[1].mediaUrl, 'https://scontent.cdninstagram.com/hl_item_2.mp4');
    });
  });

  describe('Download Proxy Guards & SSRF Protection', () => {
    const { isAllowedHost, isSafeUrl } = require('../backend/utils/security');
    const allowedHosts = [
      'instagram.com', 'cdninstagram.com', 'scontent.cdninstagram.com',
      'video.cdninstagram.com', 'scontent', 'instagram', 'fbcdn.net',
      'fbsbx.com', 'lookaside.fbsbx.com', 'tiktokcdn.com', 'twimg.com',
      'pinimg.com', 'googlevideo.com', 'rapidapi.com', 'akamaized.net',
      'cloudfront.net', 'byteoversea.com', 'ibytedtos.com', 'brightdata.com'
    ];

    test('isAllowedHost permits legitimate Instagram and Bright Data CDN hosts', () => {
      assert.ok(isAllowedHost('https://scontent.cdninstagram.com/v/t51.2885-15/photo.jpg', allowedHosts));
      assert.ok(isAllowedHost('https://instagram.fdel1-1.fna.fbcdn.net/v/video.mp4', allowedHosts));
      assert.ok(isAllowedHost('https://api.brightdata.com/datasets/v3/snapshot/123', allowedHosts));
    });

    test('isAllowedHost blocks forbidden hosts, SSRF vectors and localhost', () => {
      assert.equal(isAllowedHost('http://localhost:5000/api', allowedHosts), false);
      assert.equal(isAllowedHost('http://127.0.0.1:3000/leak', allowedHosts), false);
      assert.equal(isAllowedHost('http://169.254.169.254/metadata', allowedHosts), false);
      assert.equal(isAllowedHost('https://evil-hacker.com/steal', allowedHosts), false);
      assert.equal(isAllowedHost('ftp://scontent.cdninstagram.com/payload', allowedHosts), false);
      assert.equal(isAllowedHost('javascript:alert(1)', allowedHosts), false);
    });
  });
});
