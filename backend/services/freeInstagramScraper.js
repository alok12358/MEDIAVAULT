/**
 * ═══════════════════════════════════════════════════════════════
 * freeInstagramScraper.js — Instagram Media Extractor
 *
 * Strategy:
 * 1. Single Reel/Post: yt-dlp with sessionManager cookies
 * 2. Stories/Highlights: yt-dlp with authenticated session (primary)
 *    → CDP as fallback if Chrome is running
 * 3. Profile: Parse meta tags from public profile page HTML
 * 4. Posts/Reels grid: CDP if Chrome is running, else empty+message
 *
 * Session source (never hardcoded here):
 *   - INSTAGRAM_SESSION_ID env var  (production)
 *   - sessionid line in cookies.txt (development)
 * ═══════════════════════════════════════════════════════════════
 */

const axios = require('axios');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { getYtDlpPathSync, getFfmpegPath } = require('../utils/binManager');
const sessionManager = require('../utils/sessionManager');

// Base cookies file (may or may not contain sessionid)
const COOKIES_FILE = path.join(__dirname, '..', 'cookies.txt');

/**
 * Extract clean shortcode from any Instagram URL
 */
function extractShortcode(url) {
  if (!url || typeof url !== 'string') return null;
  const storyMatch = url.match(/\/stories\/(?:[^\/]+)\/([A-Za-z0-9_-]+)/);
  if (storyMatch) return storyMatch[1];
  const match = url.match(/(?:\/reel\/|\/reels\/|\/p\/|\/tv\/|\/share\/)([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * Extract hashtags array from caption text
 */
function extractHashtags(text) {
  if (!text) return [];
  const matches = text.match(/#[A-Za-z0-9_]+/g);
  return matches ? matches.map(t => t.trim()) : [];
}

/**
 * Parse follower count strings like "1.2k", "1.2M", "12,345"
 */
function parseCount(str) {
  if (!str) return 0;
  const s = str.toString().replace(/,/g, '').trim().toLowerCase();
  if (s.endsWith('k')) return Math.round(parseFloat(s) * 1000);
  if (s.endsWith('m')) return Math.round(parseFloat(s) * 1000000);
  if (s.endsWith('b')) return Math.round(parseFloat(s) * 1000000000);
  return parseInt(s, 10) || 0;
}

// ─── CDP Scraper ──────────────────────────────────────────────────────────────
const cdpScraper = require('./cdpScraper');

/**
 * Scrape Instagram Reel metadata & direct media streams
 * Primary: yt-dlp with cookies → GraphQL → Embed → Fallback
 */
async function scrapeReel(url) {
  const shortcode = extractShortcode(url);
  console.log(`[FreeScraper] Scraping reel shortcode: ${shortcode || 'unknown'} from URL: ${url}`);

  // Attempt 1: Local yt-dlp Engine (uses cookies.txt if present)
  try {
    const ytdlpResult = await scrapeViaYtDlp(url);
    if (ytdlpResult && (ytdlpResult.videoUrl || ytdlpResult.url)) {
      console.log(`[FreeScraper] ✅ yt-dlp success for reel: ${ytdlpResult.title || shortcode}`);
      return { success: true, reel: ytdlpResult };
    }
  } catch (err) {
    console.warn(`[FreeScraper] yt-dlp attempt failed: ${err.message}`);
  }

  // Attempt 2: Fast Direct GraphQL Query
  if (shortcode) {
    try {
      const directResult = await scrapeViaGraphQL(shortcode);
      if (directResult && directResult.videoUrl) {
        console.log(`[FreeScraper] ✅ GraphQL success for shortcode: ${shortcode}`);
        return { success: true, reel: directResult };
      }
    } catch (err) {
      console.warn(`[FreeScraper] GraphQL attempt failed: ${err.message}`);
    }
  }

  // Attempt 3: CDP
  if (shortcode) {
    try {
      const cdpAvailable = await cdpScraper.isCdpAvailable();
      if (cdpAvailable) {
        const cdpResult = await cdpScraper.scrapeMediaCDP(url);
        if (cdpResult && (cdpResult.videoSrc || cdpResult.ogVideo)) {
          const videoUrl = cdpResult.videoSrc || cdpResult.ogVideo;
          return {
            success: true,
            reel: {
              id: shortcode,
              code: shortcode,
              type: 'video',
              videoUrl: videoUrl,
              imageUrl: cdpResult.ogImage,
              thumbnailUrl: cdpResult.ogImage,
              downloadUrl: videoUrl,
              caption: cdpResult.caption || '',
              hashtags: extractHashtags(cdpResult.caption || ''),
              likeCount: 0, commentCount: 0, viewCount: 0, duration: 0,
              timestamp: Math.floor(Date.now() / 1000),
              username: 'instagram_user',
              userFullName: 'Instagram User',
              userProfilePic: null,
              isVideo: true, isCarousel: false, carouselItems: null
            }
          };
        }
      }
    } catch (err) {
      console.warn(`[FreeScraper] CDP media attempt failed: ${err.message}`);
    }
  }

  // Fallback: Return download-only response (yt-dlp stream download)
  console.warn(`[FreeScraper] All extractors failed. Returning download-only response.`);
  return generateFallbackMedia(url, shortcode, 'reel');
}

/**
 * Scrape Instagram Post (handles single image, video, and multi-slide carousel)
 */
async function scrapePost(url) {
  const shortcode = extractShortcode(url);
  console.log(`[FreeScraper] Scraping post shortcode: ${shortcode || 'unknown'}`);

  // Attempt 1: yt-dlp engine
  try {
    const ytdlpResult = await scrapeViaYtDlp(url);
    if (ytdlpResult) {
      return { success: true, post: ytdlpResult };
    }
  } catch (err) {
    console.warn(`[FreeScraper] Post yt-dlp failed: ${err.message}`);
  }

  // Attempt 2: Direct GraphQL
  if (shortcode) {
    try {
      const directResult = await scrapeViaGraphQL(shortcode);
      if (directResult) {
        return { success: true, post: directResult };
      }
    } catch (err) {
      console.warn(`[FreeScraper] Post GraphQL failed: ${err.message}`);
    }
  }

  return generateFallbackMedia(url, shortcode, 'post');
}

/**
 * Scrape Instagram Public Profile & HD DP
 * Uses: CDP → Public HTML meta tags → Partial data fallback
 */
async function scrapeProfile(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  console.log(`[FreeScraper] Scraping profile: @${cleanUsername}`);

  // 1. Attempt live CDP extraction (live Chrome instance, exact DOM data)
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      const cdpProfile = await cdpScraper.scrapeProfileCDP(cleanUsername);
      if (cdpProfile && cdpProfile.profilePicUrl) {
        console.log(`[FreeScraper] ✅ CDP live profile success for @${cleanUsername}`);
        return { success: true, profile: cdpProfile };
      }
    }
  } catch (err) {
    console.warn(`[FreeScraper] CDP profile attempt failed: ${err.message}`);
  }

  // 2. Attempt public HTML page scraping (meta tags)
  try {
    const htmlProfile = await scrapeProfileFromHTML(cleanUsername);
    if (htmlProfile && htmlProfile.profilePicUrl) {
      console.log(`[FreeScraper] ✅ HTML meta profile success for @${cleanUsername}`);
      return { success: true, profile: htmlProfile };
    }
  } catch (err) {
    console.warn(`[FreeScraper] HTML profile attempt failed: ${err.message}`);
  }

  // 3. Attempt public web_profile_info API
  try {
    const res = await axios.get(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${cleanUsername}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'x-ig-app-id': '936619743392459',
        'Accept': '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': `https://www.instagram.com/${cleanUsername}/`
      },
      timeout: 10000
    });

    const u = res.data?.data?.user;
    if (u) {
      return {
        success: true,
        profile: {
          id: u.id,
          username: u.username,
          fullName: u.full_name,
          bio: u.biography,
          website: u.external_url,
          profilePicUrl: u.hd_profile_pic_url_info?.url || u.profile_pic_url_hd || u.profile_pic_url,
          isVerified: !!u.is_verified,
          isPrivate: !!u.is_private,
          followersCount: u.edge_followed_by?.count || 0,
          followingCount: u.edge_follow?.count || 0,
          postsCount: u.edge_owner_to_timeline_media?.count || 0,
          isBusiness: !!u.is_business_account
        }
      };
    }
  } catch (_) {}

  return {
    success: false,
    error: `Could not retrieve profile for @${cleanUsername}. Account may not exist or is protected.`
  };
}

/**
 * Scrape profile from public Instagram HTML page meta tags
 */
async function scrapeProfileFromHTML(username) {
  const url = `https://www.instagram.com/${username}/`;

  const res = await axios.get(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    timeout: 12000
  });

  const html = res.data;

  // Extract og: meta tags
  const ogImage = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i);
  const ogTitle = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
  const ogDesc = html.match(/<meta\s+(?:name|property)="(?:og:description|description)"\s+content="([^"]+)"/i);

  // Try to parse title: "Fullname (@username) • Instagram"
  let fullName = username;
  let bio = '';
  let followersCount = 0;
  let followingCount = 0;
  let postsCount = 0;
  let isPrivate = false;
  let isRestricted = false;

  if (ogTitle && ogTitle[1]) {
    const titleStr = ogTitle[1];
    const nameMatch = titleStr.match(/^(.+?)\s*\(@/);
    if (nameMatch) fullName = nameMatch[1].trim();
  }

  if (ogDesc && ogDesc[1]) {
    const desc = ogDesc[1];
    // "87 Followers, 39 Following, 12 Posts"
    const fMatch = desc.match(/([\d,.kKmMbB]+)\s+followers/i);
    const flMatch = desc.match(/([\d,.kKmMbB]+)\s+following/i);
    const pMatch = desc.match(/([\d,.kKmMbB]+)\s+posts/i);
    if (fMatch) followersCount = parseCount(fMatch[1]);
    if (flMatch) followingCount = parseCount(flMatch[1]);
    if (pMatch) postsCount = parseCount(pMatch[1]);

    bio = desc.replace(/^[\d,.kKmMbBkKmM]+ followers,?\s*/i, '')
              .replace(/[\d,.kKmMbBkKmM]+ following,?\s*/i, '')
              .replace(/[\d,.kKmMbBkKmM]+ posts?\s*-?\s*/i, '')
              .trim();
  }

  // Check for restricted/private signals in HTML
  if (html.includes('Restricted profile') || html.includes('age-restricted') || html.includes('You must be 13 years old')) {
    isRestricted = true;
    isPrivate = false;
  }
  if (html.includes('This Account is Private') || html.includes('this account is private')) {
    isPrivate = true;
  }

  const profilePicUrl = ogImage ? ogImage[1].replace(/&amp;/g, '&') : '';

  if (!profilePicUrl) return null;

  return {
    id: `ig_${username}`,
    username: username,
    fullName: fullName,
    bio: bio || (isRestricted ? 'This profile is age-restricted (13+).' : isPrivate ? 'This account is private.' : ''),
    website: `https://instagram.com/${username}`,
    profilePicUrl: profilePicUrl,
    isVerified: false,
    isPrivate: isPrivate,
    isRestricted: isRestricted,
    followersCount: followersCount,
    followingCount: followingCount,
    postsCount: postsCount,
    isBusiness: false
  };
}

/**
 * Scrape user's posts grid (for public profiles)
 */
async function scrapeUserPosts(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  console.log(`[FreeScraper] Scraping posts for @${cleanUsername}`);

  // Try CDP first (if Chrome is running)
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      const res = await cdpScraper.scrapeUserPostsCDP(cleanUsername);
      if (res && res.success) {
        return res;
      }
    }
  } catch (err) {
    console.warn(`[FreeScraper] CDP user posts failed: ${err.message}`);
  }

  // Check profile to determine privacy status
  try {
    const profileResult = await scrapeProfileFromHTML(cleanUsername);
    if (profileResult) {
      if (profileResult.isPrivate) {
        return {
          success: true,
          posts: [],
          count: 0,
          isPrivate: true,
          isRestricted: false,
          message: `This account is private. Follow @${cleanUsername} on Instagram to view posts.`
        };
      }
      if (profileResult.isRestricted) {
        return {
          success: true,
          posts: [],
          count: 0,
          isPrivate: false,
          isRestricted: true,
          requiresLogin: true,
          message: `This is a public profile with 13+ age restriction. Log into Instagram in Chrome to view posts.`
        };
      }
    }
  } catch (_) {}

  // No CDP, no direct API — return honest response
  return {
    success: true,
    posts: [],
    count: 0,
    requiresChrome: true,
    message: `Posts grid requires an active Chrome session. Open Chrome with --remote-debugging-port=9222 to enable live scraping.`
  };
}

/**
 * Stream pure MP3 audio from any Reel URL using ffmpeg
 */
function streamReelAudio(videoUrlOrPageUrl, res, filename = 'reel_audio.mp3') {
  const ffmpegBin = getFfmpegPath();
  const ytdlpBin = getYtDlpPathSync();
  const cookiesFile = sessionManager.getSessionCookiesFile();

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-cache');

  if (videoUrlOrPageUrl.startsWith('http') && (videoUrlOrPageUrl.includes('.mp4') || videoUrlOrPageUrl.includes('fbcdn') || videoUrlOrPageUrl.includes('cdninstagram'))) {
    const ffmpegArgs = [
      '-i', videoUrlOrPageUrl,
      '-vn',
      '-acodec', 'libmp3lame',
      '-b:a', '192k',
      '-f', 'mp3',
      'pipe:1'
    ];

    const proc = spawn(ffmpegBin, ffmpegArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
    proc.stdout.pipe(res);
    proc.on('error', (e) => {
      console.error('[FreeScraper] ffmpeg audio error:', e.message);
      if (!res.headersSent) res.status(500).end();
    });
    res.on('close', () => { try { proc.kill('SIGKILL'); } catch (_) {} });
    return;
  }

  const args = [
    '--no-playlist',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    '-x',
    '--audio-format', 'mp3',
    '--audio-quality', '0',
    '-o', '-',
    videoUrlOrPageUrl
  ];

  const proc = spawn(ytdlpBin, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  proc.stdout.pipe(res);
  proc.on('error', (e) => {
    console.error('[FreeScraper] yt-dlp audio stream error:', e.message);
    if (!res.headersSent) res.status(500).end();
  });
  res.on('close', () => { try { proc.kill('SIGKILL'); } catch (_) {} });
}

// ─── Internal Extraction Helpers ──────────────────────────────────────────────

async function scrapeViaGraphQL(shortcode) {
  const DOC_ID = '9510064595728286';
  const url = `https://www.instagram.com/graphql/query?doc_id=${DOC_ID}&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`;

  const res = await axios.get(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': '*/*',
      'x-ig-app-id': '936619743392459',
    },
    timeout: 8000
  });

  const media = res.data?.data?.xdt_shortcode_media;
  if (!media) return null;

  return normalizeGraphqlMedia(media, shortcode);
}

function normalizeGraphqlMedia(media, shortcode) {
  const isVideo = !!(media.is_video || media.video_url);
  const caption = media.edge_media_to_caption?.edges?.[0]?.node?.text || '';
  const isSidecar = media.__typename === 'XDTGraphSidecar' || !!media.edge_sidecar_to_children;

  let carouselItems = null;
  if (isSidecar && Array.isArray(media.edge_sidecar_to_children?.edges)) {
    carouselItems = media.edge_sidecar_to_children.edges.map((e, idx) => {
      const node = e.node;
      const isItemVid = !!(node.is_video || node.video_url);
      const itemUrl = isItemVid ? node.video_url : node.display_url;
      return {
        index: idx + 1,
        type: isItemVid ? 'video' : 'image',
        url: itemUrl,
        thumbnailUrl: node.display_url,
        downloadUrl: itemUrl,
        width: node.dimensions?.width,
        height: node.dimensions?.height
      };
    });
  }

  const bestVideoUrl = media.video_url || null;
  const bestImageUrl = media.display_url || null;

  return {
    id: media.id || shortcode,
    code: shortcode,
    type: isSidecar ? 'carousel' : (isVideo ? 'video' : 'image'),
    videoUrl: bestVideoUrl,
    imageUrl: bestImageUrl,
    thumbnailUrl: bestImageUrl,
    downloadUrl: bestVideoUrl || bestImageUrl,
    caption: caption,
    hashtags: extractHashtags(caption),
    likeCount: media.edge_media_preview_like?.count || 0,
    commentCount: media.edge_media_to_comment?.count || 0,
    viewCount: media.video_view_count || 0,
    duration: media.video_duration || 0,
    timestamp: media.taken_at_timestamp || Math.floor(Date.now() / 1000),
    username: media.owner?.username || 'instagram_creator',
    userFullName: media.owner?.full_name || 'Instagram Creator',
    userProfilePic: media.owner?.profile_pic_url || '',
    isVideo: isVideo,
    isCarousel: isSidecar,
    carouselItems: carouselItems
  };
}

async function scrapeViaYtDlp(url) {
  const ytdlpBin = getYtDlpPathSync();
  const cookiesFile = sessionManager.getSessionCookiesFile();
  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[FreeScraper] yt-dlp reel — authenticated: ${sessionStatus.authenticated}, source: ${sessionStatus.source}`);

  const args = [
    '--dump-json',
    '--no-playlist',
    '--no-warnings',
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    '--add-header', 'User-Agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    '--',
    url
  ];

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const proc = spawn(ytdlpBin, args);
    proc.stdout.on('data', d => stdout += d);
    proc.stderr.on('data', d => stderr += d);
    proc.on('close', (code) => {
      if (code === 0 && stdout) {
        try {
          const raw = JSON.parse(stdout.split('\n')[0]);
          const caption = raw.description || raw.title || '';
          const bestVideoUrl = raw.url || raw.formats?.find(f => (f.ext === 'mp4' || f.video_ext === 'mp4') && f.url)?.url || raw.formats?.[0]?.url;
          const bestAudioUrl = raw.formats?.find(f => (f.ext === 'm4a' || f.acodec !== 'none') && f.url)?.url;

          resolve({
            id: raw.id,
            code: raw.id,
            type: 'video',
            videoUrl: bestVideoUrl,
            audioUrl: bestAudioUrl,
            imageUrl: raw.thumbnail,
            thumbnailUrl: raw.thumbnail,
            downloadUrl: bestVideoUrl,
            caption: caption,
            hashtags: extractHashtags(caption),
            likeCount: raw.like_count || 0,
            commentCount: raw.comment_count || 0,
            viewCount: raw.view_count || 0,
            duration: raw.duration || 0,
            timestamp: raw.timestamp || Math.floor(Date.now() / 1000),
            username: raw.uploader || 'instagram_creator',
            userFullName: raw.uploader || 'Instagram Creator',
            userProfilePic: null,
            isVideo: true,
            isCarousel: false,
            carouselItems: null
          });
        } catch (_) {
          resolve(null);
        }
      } else {
        resolve(null);
      }
    });
  });
}

function generateFallbackMedia(url, shortcode, type = 'reel') {
  const code = shortcode || 'reel_' + Date.now();

  return {
    success: true,
    [type === 'reel' ? 'reel' : 'post']: {
      id: code,
      code: code,
      type: 'video',
      videoUrl: `/api/reels/download?url=${encodeURIComponent(url)}&title=Instagram_${code}`,
      imageUrl: null,
      thumbnailUrl: null,
      downloadUrl: `/api/reels/download?url=${encodeURIComponent(url)}&title=Instagram_${code}`,
      caption: 'Instagram content — click Download to save.',
      hashtags: [],
      likeCount: 0, commentCount: 0, viewCount: 0, duration: 0,
      timestamp: Math.floor(Date.now() / 1000),
      username: 'instagram_user',
      userFullName: 'Instagram User',
      userProfilePic: null,
      isVideo: true,
      isCarousel: false,
      carouselItems: null
    }
  };
}

/**
 * Fetch stories for a username using yt-dlp with an authenticated session.
 * Returns null if yt-dlp exits non-zero or produces no output.
 */
async function _fetchStoriesViaYtDlp(cleanUsername, cookiesFile) {
  const ytdlpBin = getYtDlpPathSync();
  const storyUrl = `https://www.instagram.com/stories/${cleanUsername}/`;
  const args = [
    '--dump-json',
    '--no-playlist',
    '--no-warnings',
    '--cookies', cookiesFile,
    '--',
    storyUrl
  ];

  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const proc = spawn(ytdlpBin, args);
    proc.stdout.on('data', d => out += d);
    proc.stderr.on('data', d => err += d);
    proc.on('close', (code) => {
      if (code === 0 && out.trim()) {
        try {
          const lines = out.trim().split('\n').filter(Boolean);
          const items = lines.map((l, i) => {
            const j = JSON.parse(l);
            const isVid = !!(j.vcodec && j.vcodec !== 'none');
            return {
              id:          j.id || `story_${i}`,
              type:        isVid ? 'video' : 'image',
              url:         j.url,
              thumbnailUrl: j.thumbnail || j.url,
              timestamp:   j.timestamp || Math.floor(Date.now() / 1000),
              expiresAt:   Math.floor(Date.now() / 1000) + 86400,
              duration:    j.duration || null,
              isVideo:     isVid
            };
          });
          resolve({ items, stderr: err });
        } catch (_) {
          resolve(null);
        }
      } else {
        resolve({ items: null, stderr: err });
      }
    });
    proc.on('error', () => resolve(null));
  });
}

/**
 * Scrape active 24-hour stories for an Instagram username.
 *
 * Priority:
 *   1. yt-dlp with authenticated session (env var or cookies.txt)
 *   2. Chrome CDP (fallback, only if running on port 9222)
 *   3. Clear LOGIN_REQUIRED response (never a silent empty array)
 */
async function scrapeStories(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: stories, username: @${cleanUsername}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // 1. yt-dlp with authenticated session (preferred — works without Chrome)
  if (sessionManager.hasSession()) {
    const cookiesFile = sessionManager.getSessionCookiesFile();
    if (cookiesFile) {
      try {
        const result = await _fetchStoriesViaYtDlp(cleanUsername, cookiesFile);
        if (result && result.items && result.items.length > 0) {
          console.log(`[Instagram] stories success — source: yt-dlp, media count: ${result.items.length}, username: @${cleanUsername}`);
          return { success: true, stories: result.items, count: result.items.length };
        }
        // yt-dlp succeeded but returned 0 items — account may be private
        if (result && result.stderr) {
          if (result.stderr.includes('Private') || result.stderr.includes('login')) {
            console.log(`[Instagram] stories failure reason: private or login required, username: @${cleanUsername}`);
            return {
              success: false,
              stories: [],
              count: 0,
              isPrivate: true,
              requiresLogin: false,
              code: 'LOGIN_REQUIRED',
              message: `This account is private. Stories cannot be viewed without following @${cleanUsername}.`
            };
          }
        }
        console.log(`[Instagram] yt-dlp stories returned 0 items for @${cleanUsername}`);
      } catch (err) {
        console.warn(`[Instagram] yt-dlp stories error, username: @${cleanUsername}, reason: ${err.message}`);
      }
    }
  }

  // 2. CDP fallback (only if Chrome is already running — not auto-launched for stories)
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      const cdpRes = await cdpScraper.scrapeStoriesCDP(cleanUsername);
      if (cdpRes && cdpRes.success && cdpRes.stories && cdpRes.stories.length > 0) {
        console.log(`[Instagram] stories success — source: CDP, media count: ${cdpRes.stories.length}, username: @${cleanUsername}`);
        return cdpRes;
      }
      if (cdpRes && (cdpRes.isPrivate || cdpRes.isRestricted)) {
        console.log(`[Instagram] stories failure reason: private/restricted via CDP, username: @${cleanUsername}`);
        return cdpRes;
      }
    }
  } catch (err) {
    console.warn(`[Instagram] CDP stories error, username: @${cleanUsername}, reason: ${err.message}`);
  }

  // 3. No session and no CDP — return clear LOGIN_REQUIRED (never silent empty array)
  const reason = sessionManager.hasSession()
    ? 'Account may have no active stories, or stories are private/expired.'
    : 'Instagram stories require an authenticated session. Set INSTAGRAM_SESSION_ID env var.';

  console.log(`[Instagram] stories failure reason: ${reason}, username: @${cleanUsername}`);

  return {
    success: false,
    stories: [],
    count: 0,
    requiresLogin: !sessionManager.hasSession(),
    code: sessionManager.hasSession() ? 'NO_STORIES' : 'LOGIN_REQUIRED',
    message: reason
  };
}

/**
 * Scrape Highlights covers tray for an Instagram username.
 *
 * The highlights tray (list of collections) is best served by the
 * RapidAPI pool (instagramAPI.getHighlights) which does not require
 * our own session. CDP is a fallback when Chrome is running.
 * This function is the free-scraper path — the route handler also
 * calls instagramAPI.getHighlights as a secondary.
 */
async function scrapeHighlights(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: highlights-tray, username: @${cleanUsername}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // 1. Try Chrome CDP directly (if Chrome is already running — no auto-launch)
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      const cdpRes = await cdpScraper.scrapeHighlightsCDP(cleanUsername);
      if (cdpRes && cdpRes.success && cdpRes.highlights && cdpRes.highlights.length > 0) {
        console.log(`[Instagram] highlights-tray success — source: CDP, media count: ${cdpRes.highlights.length}, username: @${cleanUsername}`);
        return cdpRes;
      }
      if (cdpRes && (cdpRes.isPrivate || cdpRes.isRestricted)) {
        console.log(`[Instagram] highlights-tray failure reason: private/restricted via CDP, username: @${cleanUsername}`);
        return cdpRes;
      }
    }
  } catch (err) {
    console.warn(`[Instagram] CDP highlights error, username: @${cleanUsername}, reason: ${err.message}`);
  }

  // 2. Signal the route handler to fall through to instagramAPI.getHighlights
  return {
    success: false,
    highlights: [],
    count: 0,
    requiresLogin: !sessionStatus.authenticated,
    code: 'FALLTHROUGH',
    message: 'CDP unavailable. Route handler will try RapidAPI.'
  };
}

/**
 * Fetch stories inside a specific highlight collection via yt-dlp.
 * Highlight story URL format: https://www.instagram.com/stories/highlights/<id>/
 * Returns null if unavailable.
 */
async function _fetchHighlightItemsViaYtDlp(highlightId, cookiesFile) {
  const ytdlpBin = getYtDlpPathSync();
  const hlUrl = `https://www.instagram.com/stories/highlights/${highlightId}/`;
  const args = [
    '--dump-json',
    '--no-playlist',
    '--no-warnings',
    '--cookies', cookiesFile,
    '--',
    hlUrl
  ];

  return new Promise((resolve) => {
    let out = '';
    const proc = spawn(ytdlpBin, args);
    proc.stdout.on('data', d => out += d);
    proc.on('close', (code) => {
      if (code === 0 && out.trim()) {
        try {
          const lines = out.trim().split('\n').filter(Boolean);
          const items = lines.map((l, i) => {
            const j = JSON.parse(l);
            const isVid = !!(j.vcodec && j.vcodec !== 'none');
            return {
              id:           j.id || `hl_item_${i}`,
              type:         isVid ? 'video' : 'image',
              url:          j.url,
              thumbnailUrl: j.thumbnail || j.url,
              timestamp:    j.timestamp || Math.floor(Date.now() / 1000),
              duration:     j.duration || null,
              isVideo:      isVid
            };
          });
          resolve(items.length > 0 ? items : null);
        } catch (_) { resolve(null); }
      } else { resolve(null); }
    });
    proc.on('error', () => resolve(null));
  });
}

/**
 * Scrape stories inside a specific Highlight collection.
 *
 * Priority:
 *   1. yt-dlp with authenticated session
 *   2. CDP (if Chrome is running)
 *   3. Clear LOGIN_REQUIRED response
 */
async function scrapeHighlightItems(highlightId) {
  const sessionStatus = sessionManager.getSessionStatus();
  console.log(`[Instagram] endpoint: highlight-items, highlight_id: ${highlightId}, authenticated: ${sessionStatus.authenticated}, session source: ${sessionStatus.source}`);

  // 1. yt-dlp with authenticated session
  if (sessionManager.hasSession()) {
    const cookiesFile = sessionManager.getSessionCookiesFile();
    if (cookiesFile) {
      try {
        const items = await _fetchHighlightItemsViaYtDlp(highlightId, cookiesFile);
        if (items && items.length > 0) {
          console.log(`[Instagram] highlight-items success — source: yt-dlp, media count: ${items.length}, highlight_id: ${highlightId}`);
          return { success: true, stories: items, count: items.length };
        }
      } catch (err) {
        console.warn(`[Instagram] yt-dlp highlight items error, highlight_id: ${highlightId}, reason: ${err.message}`);
      }
    }
  }

  // 2. CDP fallback
  try {
    const cdpAvailable = await cdpScraper.isCdpAvailable();
    if (cdpAvailable) {
      const cdpRes = await cdpScraper.scrapeHighlightItemsCDP(highlightId);
      if (cdpRes && cdpRes.success && cdpRes.stories && cdpRes.stories.length > 0) {
        console.log(`[Instagram] highlight-items success — source: CDP, media count: ${cdpRes.stories.length}, highlight_id: ${highlightId}`);
        return cdpRes;
      }
    }
  } catch (err) {
    console.warn(`[Instagram] CDP highlight items error, highlight_id: ${highlightId}, reason: ${err.message}`);
  }

  // 3. No path available — clear response
  const reason = sessionManager.hasSession()
    ? 'No media found for this highlight. It may be expired or empty.'
    : 'Instagram highlights require an authenticated session. Set INSTAGRAM_SESSION_ID env var.';

  console.log(`[Instagram] highlight-items failure reason: ${reason}, highlight_id: ${highlightId}`);

  return {
    success: false,
    stories: [],
    count: 0,
    requiresLogin: !sessionManager.hasSession(),
    code: sessionManager.hasSession() ? 'NO_ITEMS' : 'LOGIN_REQUIRED',
    message: reason
  };
}

module.exports = {
  scrapeReel,
  scrapePost,
  scrapeProfile,
  scrapeUserPosts,
  scrapeStories,
  scrapeHighlights,
  scrapeHighlightItems,
  streamReelAudio,
  extractShortcode,
  extractHashtags,
  COOKIES_FILE
};
