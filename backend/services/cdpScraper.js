/**
 * ═══════════════════════════════════════════════════════════════
 * cdpScraper.js — Real-Time Instagram Scraper via Chrome DevTools Protocol
 * Connects directly to active Chrome instance on port 9222
 * Bypasses 401/429 login roadblocks to extract real CDN media,
 * real profile images, real stats, and accurate privacy flags.
 * ═══════════════════════════════════════════════════════════════
 */

const axios = require('axios');
const chromeSupervisor = require('./chromeSupervisor');
const CDP_BASE = 'http://127.0.0.1:9222';

/**
 * Check if local Chrome CDP debugger is running, auto-starting if needed
 */
async function isCdpAvailable() {
  try {
    const res = await axios.get(`${CDP_BASE}/json/version`, { timeout: 1200 });
    if (res.status === 200) return true;
  } catch (_) {}
  return await chromeSupervisor.ensureChrome();
}

/**
 * Helper to run a page evaluation inside Chrome via CDP and close tab automatically
 */
async function runCdpEvaluation(url, expression, waitMs = 1500, timeoutMs = 8000) {
  let target = null;
  let ws = null;

  try {
    const createRes = await axios.put(`${CDP_BASE}/json/new?${encodeURI(url)}`, {}, { timeout: 3000 });
    target = createRes.data;
    if (!target || !target.webSocketDebuggerUrl) return null;

    return await new Promise((resolve) => {
      let resolved = false;

      const timer = setTimeout(async () => {
        if (!resolved) {
          resolved = true;
          cleanup();
          resolve(null);
        }
      }, timeoutMs);

      async function cleanup() {
        try { if (ws) ws.close(); } catch (_) {}
        try { if (target?.id) await axios.get(`${CDP_BASE}/json/close/${target.id}`, { timeout: 2000 }); } catch (_) {}
      }

      ws = new WebSocket(target.webSocketDebuggerUrl);

      ws.onopen = () => {
        setTimeout(() => {
          if (resolved) return;
          try {
            ws.send(JSON.stringify({
              id: 1,
              method: 'Runtime.evaluate',
              params: {
                expression,
                returnByValue: true
              }
            }));
          } catch (e) {
            if (!resolved) {
              resolved = true;
              cleanup();
              resolve(null);
            }
          }
        }, waitMs);
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.id === 1) {
            if (!resolved) {
              resolved = true;
              clearTimeout(timer);
              cleanup();
              resolve(msg.result?.result?.value ?? null);
            }
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          cleanup();
          resolve(null);
        }
      };
    });
  } catch (err) {
    if (target?.id) {
      try { await axios.get(`${CDP_BASE}/json/close/${target.id}`, { timeout: 2000 }); } catch (_) {}
    }
    return null;
  }
}

/**
 * Extract live profile info for any Instagram username
 */
async function scrapeProfileCDP(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) return null;

  const url = `https://www.instagram.com/${cleanUsername}/`;
  const expression = `(() => {
    const title = document.title || '';
    const metaDesc = document.querySelector('meta[property="og:description"]')?.content || '';
    const metaImg = document.querySelector('meta[property="og:image"]')?.content || '';
    const bodyText = document.body.innerText || '';

    const isRestricted = bodyText.includes('Restricted profile') || bodyText.includes('You must be 13 years old');
    const isPrivate = bodyText.includes('This Account is Private') || bodyText.includes('This account is private');

    // Parse counts from meta description: "87 followers, 39 following, 12 posts"
    let followers = 0, following = 0, posts = 0;
    const fMatch = metaDesc.match(/([0-9.,kKmMbB]+)\\s*followers/i);
    if (fMatch) {
      const fStr = fMatch[1].replace(/,/g, '');
      followers = fStr.toLowerCase().endsWith('k') ? Math.round(parseFloat(fStr) * 1000)
                : fStr.toLowerCase().endsWith('m') ? Math.round(parseFloat(fStr) * 1000000)
                : parseInt(fStr, 10) || 0;
    }

    const flMatch = metaDesc.match(/([0-9.,kKmMbB]+)\\s*following/i);
    if (flMatch) {
      const flStr = flMatch[1].replace(/,/g, '');
      following = flStr.toLowerCase().endsWith('k') ? Math.round(parseFloat(flStr) * 1000)
                : flStr.toLowerCase().endsWith('m') ? Math.round(parseFloat(flStr) * 1000000)
                : parseInt(flStr, 10) || 0;
    }

    const pMatch = metaDesc.match(/([0-9.,kKmMbB]+)\\s*posts/i);
    if (pMatch) {
      const pStr = pMatch[1].replace(/,/g, '');
      posts = pStr.toLowerCase().endsWith('k') ? Math.round(parseFloat(pStr) * 1000)
            : pStr.toLowerCase().endsWith('m') ? Math.round(parseFloat(pStr) * 1000000)
            : parseInt(pStr, 10) || 0;
    }

    // Parse Full Name from title e.g. "isika_patel🌹 (@isika_917) • Instagram photos and videos"
    let fullName = '';
    const nameMatch = title.match(/^(.+?)\\s*\\(@/);
    if (nameMatch) fullName = nameMatch[1].trim();

    return {
      username: '${cleanUsername}',
      fullName: fullName || '${cleanUsername}',
      followersCount: followers,
      followingCount: following,
      postsCount: posts,
      profilePicUrl: metaImg,
      isPrivate: isPrivate,
      isRestricted: isRestricted,
      bio: isRestricted 
        ? 'Restricted profile (13+ login required by Instagram)' 
        : (isPrivate ? 'This account is private.' : '')
    };
  })()`;

  console.log(`[CDP] Scraping profile for @${cleanUsername}...`);
  const data = await runCdpEvaluation(url, expression, 1500, 8000);
  if (!data) return null;

  return {
    id: `ig_${cleanUsername}`,
    username: data.username,
    fullName: data.fullName,
    bio: data.bio || '',
    website: `https://instagram.com/${cleanUsername}`,
    profilePicUrl: data.profilePicUrl || '',
    isVerified: false,
    isPrivate: !!data.isPrivate,
    isRestricted: !!data.isRestricted,
    followersCount: data.followersCount,
    followingCount: data.followingCount,
    postsCount: data.postsCount,
    isBusiness: false
  };
}

/**
 * Extract live posts grid for a profile
 */
async function scrapeUserPostsCDP(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) return { success: false, posts: [] };

  const url = `https://www.instagram.com/${cleanUsername}/`;
  const expression = `(() => {
    const bodyText = document.body.innerText || '';
    const isRestricted = bodyText.includes('Restricted profile') || bodyText.includes('You must be 13 years old');
    const isPrivate = bodyText.includes('This Account is Private') || bodyText.includes('This account is private');

    if (isPrivate) {
      return {
        isPrivate: true,
        isRestricted: false,
        posts: [],
        message: 'This account is private.'
      };
    }

    if (isRestricted) {
      return {
        isPrivate: false,
        isRestricted: true,
        posts: [],
        message: 'This is a public profile, but Instagram has a 13+ age restriction on it. Log in to Instagram in Chrome to view posts.'
      };
    }

    const postLinks = Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')).map((a, idx) => {
      const href = a.href;
      const shortcodeMatch = href.match(/(?:\\/p\\/|\\/reel\\/)([A-Za-z0-9_-]+)/);
      const shortcode = shortcodeMatch ? shortcodeMatch[1] : 'post_' + idx;
      const isVideo = href.includes('/reel/');
      const img = a.querySelector('img');
      const imgSrc = img ? img.src : null;
      const imgAlt = img ? img.alt : '';

      return {
        id: shortcode,
        code: shortcode,
        type: isVideo ? 'video' : 'image',
        caption: imgAlt || ('Instagram post by @' + '${cleanUsername}'),
        imageUrl: imgSrc,
        thumbnailUrl: imgSrc,
        videoUrl: isVideo ? ('/api/reels/download?url=' + encodeURIComponent(href)) : null,
        downloadUrl: isVideo ? ('/api/reels/download?url=' + encodeURIComponent(href)) : imgSrc,
        username: '${cleanUsername}',
        likeCount: 0,
        commentCount: 0,
        viewCount: 0,
        duration: 0,
        isVideo: isVideo
      };
    });

    return {
      isPrivate: false,
      isRestricted: false,
      posts: postLinks
    };
  })()`;

  console.log(`[CDP] Scraping posts grid for @${cleanUsername}...`);
  const data = await runCdpEvaluation(url, expression, 1500, 8500);
  if (!data) return { success: false, posts: [] };

  return {
    success: true,
    isPrivate: !!data.isPrivate,
    isRestricted: !!data.isRestricted,
    posts: data.posts || [],
    count: (data.posts || []).length,
    message: data.message || ''
  };
}

/**
 * Extract reel/post metadata via CDP for single link
 */
async function scrapeMediaCDP(mediaUrl) {
  const expression = `(() => {
    const videoEl = document.querySelector('video');
    const ogVideo = document.querySelector('meta[property="og:video"]')?.content || '';
    const ogImage = document.querySelector('meta[property="og:image"]')?.content || '';
    const title = document.title || '';
    const captionEl = document.querySelector('h1') || document.querySelector('article');
    const caption = captionEl ? captionEl.innerText : '';

    return {
      videoSrc: videoEl ? videoEl.src : null,
      ogVideo,
      ogImage,
      title,
      caption: caption.substring(0, 500)
    };
  })()`;

  const data = await runCdpEvaluation(mediaUrl, expression, 1500, 8000);
  return data;
}

/**
 * Scrape active 24-hour stories via CDP
 */
async function scrapeStoriesCDP(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) return { success: false, stories: [] };

  const url = `https://www.instagram.com/stories/${cleanUsername}/`;
  const expression = `(() => {
    const bodyText = document.body.innerText || '';
    const title = document.title || '';

    // Check for login required screen
    const needsLogin = bodyText.includes('Log in') && 
      (bodyText.includes('See this story before it disappears') || 
       bodyText.includes('Sign Up') || 
       bodyText.includes('Log in to Instagram') ||
       bodyText.includes('Welcome back'));

    if (needsLogin) {
      return {
        requiresLogin: true,
        stories: [],
        message: 'Instagram requires an active login session to view 24-hour stories. Log into Instagram in your Chrome browser to view and download stories.'
      };
    }

    // Check for private account
    const isPrivate = bodyText.includes('This Account is Private') || 
                      bodyText.includes('This account is private');
    if (isPrivate) {
      return {
        isPrivate: true,
        isRestricted: false,
        requiresLogin: true,
        stories: [],
        message: 'This account is private. You must follow this account on Instagram to view their stories.'
      };
    }

    const isRestricted = bodyText.includes('Restricted profile') || bodyText.includes('You must be 13 years old');
    if (isRestricted) {
      return {
        isPrivate: false,
        isRestricted: true,
        requiresLogin: true,
        stories: [],
        message: 'This is a public profile with 13+ age restriction. Log in to Instagram in Chrome to view stories.'
      };
    }

    // Check for no stories
    if (bodyText.includes('Story unavailable') || bodyText.includes('This story is no longer available')) {
      return {
        stories: [],
        message: '@${cleanUsername} has no active stories in the last 24 hours.'
      };
    }

    // Extract story video and image elements
    const stories = [];
    
    // Check videos
    const videos = Array.from(document.querySelectorAll('video'));
    videos.forEach((v, idx) => {
      const src = v.currentSrc || v.src;
      if (src && !src.startsWith('blob:')) {
        stories.push({
          id: 'story_vid_' + idx,
          type: 'video',
          url: src,
          thumbnailUrl: v.poster || src,
          isVideo: true,
          timestamp: Math.floor(Date.now() / 1000)
        });
      }
    });

    // Check images
    const images = Array.from(document.querySelectorAll('img')).filter(img => {
      const src = img.src || '';
      return (src.includes('cdninstagram') || src.includes('fbcdn') || src.includes('scontent')) && 
             img.naturalWidth > 200;
    });

    images.forEach((img, idx) => {
      stories.push({
        id: 'story_img_' + idx,
        type: 'image',
        url: img.src,
        thumbnailUrl: img.src,
        isVideo: false,
        timestamp: Math.floor(Date.now() / 1000)
      });
    });

    return {
      requiresLogin: false,
      isPrivate: false,
      stories: stories
    };
  })()`;

  console.log(`[CDP] Scraping stories for @${cleanUsername}...`);
  const data = await runCdpEvaluation(url, expression, 2000, 9000);
  if (!data) return { success: false, stories: [] };

  return {
    success: true,
    requiresLogin: !!data.requiresLogin,
    isPrivate: !!data.isPrivate,
    stories: data.stories || [],
    count: (data.stories || []).length,
    message: data.message || ''
  };
}

/**
 * Scrape Highlights tray covers from profile via CDP
 */
async function scrapeHighlightsCDP(username) {
  const cleanUsername = (username || '').replace(/^@/, '').trim();
  if (!cleanUsername) return { success: false, highlights: [] };

  const url = `https://www.instagram.com/${cleanUsername}/`;
  const expression = `(() => {
    const bodyText = document.body.innerText || '';

    // Check for login required
    const needsLogin = bodyText.includes('Log in to Instagram') && !document.querySelector('header');
    if (needsLogin) {
      return {
        requiresLogin: true,
        highlights: [],
        message: 'Instagram requires login to view highlights.'
      };
    }

    // Check for private account
    const isPrivate = bodyText.includes('This Account is Private') || bodyText.includes('This account is private');
    if (isPrivate) {
      return {
        isPrivate: true,
        isRestricted: false,
        highlights: [],
        message: 'This account is private. Highlights are hidden.'
      };
    }

    const isRestricted = bodyText.includes('Restricted profile') || bodyText.includes('You must be 13 years old');
    if (isRestricted) {
      return {
        isPrivate: false,
        isRestricted: true,
        highlights: [],
        message: 'This is a public profile with 13+ age restriction. Log in to Instagram in Chrome to view highlights.'
      };
    }

    // Look for highlight tray items
    const highlightLinks = Array.from(document.querySelectorAll('a[href*="/stories/highlights/"]'));
    const highlights = highlightLinks.map((a, idx) => {
      const href = a.href;
      const idMatch = href.match(/\\/stories\\/highlights\\/([0-9]+)/);
      const id = idMatch ? idMatch[1] : 'hl_' + idx;
      const img = a.querySelector('img');
      const titleEl = a.innerText || a.parentElement?.innerText || 'Highlight';
      const title = titleEl.split('\\n')[0].trim() || 'Highlight ' + (idx + 1);

      return {
        id: id,
        title: title,
        coverUrl: img ? img.src : '',
        itemCount: 0
      };
    });

    return {
      requiresLogin: false,
      isPrivate: false,
      highlights: highlights
    };
  })()`;

  console.log(`[CDP] Scraping highlights tray for @${cleanUsername}...`);
  const data = await runCdpEvaluation(url, expression, 1500, 8500);
  if (!data) return { success: false, highlights: [] };

  return {
    success: true,
    requiresLogin: !!data.requiresLogin,
    isPrivate: !!data.isPrivate,
    highlights: data.highlights || [],
    count: (data.highlights || []).length,
    message: data.message || ''
  };
}

/**
 * Scrape all media inside a single highlight collection via CDP
 */
async function scrapeHighlightItemsCDP(highlightId) {
  const cleanId = String(highlightId).replace(/^highlight:/, '').trim();
  if (!cleanId) return { success: false, stories: [] };

  const url = `https://www.instagram.com/stories/highlights/${cleanId}/`;
  const expression = `(() => {
    const bodyText = document.body.innerText || '';
    if (bodyText.includes('Log in') && bodyText.includes('Sign Up')) {
      return { requiresLogin: true, stories: [], message: 'Login required to view highlight items.' };
    }

    const items = [];
    const videos = Array.from(document.querySelectorAll('video'));
    videos.forEach((v, idx) => {
      const src = v.currentSrc || v.src;
      if (src && !src.startsWith('blob:')) {
        items.push({
          id: 'hl_vid_' + idx,
          type: 'video',
          url: src,
          thumbnailUrl: v.poster || src,
          isVideo: true
        });
      }
    });

    const images = Array.from(document.querySelectorAll('img')).filter(img => {
      const src = img.src || '';
      return (src.includes('cdninstagram') || src.includes('fbcdn') || src.includes('scontent')) && 
             img.naturalWidth > 200;
    });

    images.forEach((img, idx) => {
      items.push({
        id: 'hl_img_' + idx,
        type: 'image',
        url: img.src,
        thumbnailUrl: img.src,
        isVideo: false
      });
    });

    return {
      stories: items
    };
  })()`;

  console.log(`[CDP] Scraping highlight items for highlight:${cleanId}...`);
  const data = await runCdpEvaluation(url, expression, 2000, 9000);
  if (!data) return { success: false, stories: [] };

  return {
    success: true,
    stories: data.stories || [],
    count: (data.stories || []).length,
    requiresLogin: !!data.requiresLogin,
    message: data.message || ''
  };
}

/**
 * Auto-sync cookies from Chrome CDP into cookies.txt
 */
async function syncCdpCookiesToTxt() {
  try {
    const listRes = await axios.get(`${CDP_BASE}/json`, { timeout: 2000 });
    const target = listRes.data.find(t => t.webSocketDebuggerUrl);
    if (!target) return false;

    return await new Promise((resolve) => {
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      ws.onopen = () => {
        ws.send(JSON.stringify({ id: 99, method: 'Storage.getCookies' }));
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.id === 99) {
            const all = msg.result?.cookies || [];
            const igCookies = all.filter(c => c.domain.includes('instagram'));
            if (igCookies.length > 0) {
              const fs = require('fs');
              const path = require('path');
              let netscape = '# Netscape HTTP Cookie File\n# Generated automatically from Chrome CDP\n\n';
              for (const c of igCookies) {
                const domain = c.domain.startsWith('.') ? c.domain : '.' + c.domain;
                netscape += `${domain}\tTRUE\t${c.path || '/'}\t${c.secure ? 'TRUE' : 'FALSE'}\t${c.expires ? Math.floor(c.expires) : 0}\t${c.name}\t${c.value}\n`;
              }
              fs.writeFileSync(path.join(__dirname, '..', 'cookies.txt'), netscape);
              console.log(`[CDP] Auto-synced ${igCookies.length} Instagram cookies to cookies.txt`);
            }
            ws.close();
            resolve(true);
          }
        } catch (_) { resolve(false); }
      };
      ws.onerror = () => resolve(false);
      setTimeout(() => { try { ws.close(); } catch(_) {} resolve(false); }, 4000);
    });
  } catch (_) {
    return false;
  }
}

/**
 * Open Instagram Login tab in user's Chrome
 */
async function openInstagramLoginTab() {
  try {
    const res = await axios.put(`${CDP_BASE}/json/new?https://www.instagram.com/accounts/login/`, {}, { timeout: 3000 });
    return { success: true, tabId: res.data?.id };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  isCdpAvailable,
  scrapeProfileCDP,
  scrapeUserPostsCDP,
  scrapeMediaCDP,
  scrapeStoriesCDP,
  scrapeHighlightsCDP,
  scrapeHighlightItemsCDP,
  syncCdpCookiesToTxt,
  openInstagramLoginTab
};
