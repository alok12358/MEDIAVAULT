/* ═══════════════════════════════════════════════════════════════
   MediaVault — api.js
   Frontend API client — all backend calls centralized here
   ═══════════════════════════════════════════════════════════════ */

const API_BASE = '/api';

/**
 * Core fetch wrapper with auth + error handling
 */
async function apiFetch(endpoint, options = {}) {
  const token = localStorage.getItem('mv_token');
  
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  try {
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
    });

    const data = await response.json();

    if (!response.ok) {
      // Attach full JSON body as .data so callers can read code/requiresLogin/etc.
      throw new APIError(data.error || data.message || 'Something went wrong', response.status, data);
    }

    return data;
  } catch (error) {
    if (error instanceof APIError) throw error;
    throw new APIError('Network error. Please check your connection.', 0);
  }
}

class APIError extends Error {
  constructor(message, status, data = {}) {
    super(message);
    this.status = status;
    this.name = 'APIError';
    this.data = data; // full JSON body (code, requiresLogin, etc.)
  }
}

// ─── Profile ──────────────────────────────────────────────────────
const API = {
  /**
   * Get profile info by username
   */
  getProfile: (username) => apiFetch(`/profile/${encodeURIComponent(username)}`),

  /**
   * Get recent posts for a profile
   */
  getPosts: (username) => apiFetch(`/posts/${encodeURIComponent(username)}`),

  /**
   * Get reels list for a profile
   */
  getReels: (username) => apiFetch(`/reels/${encodeURIComponent(username)}`),

  /**
   * Get single reel by URL
   */
  getReelByUrl: (url) => apiFetch(`/reels/single/info?url=${encodeURIComponent(url)}`),

  /**
   * Get single post by URL
   */
  getPostByUrl: (url) => apiFetch(`/posts/single/info?url=${encodeURIComponent(url)}`),

  /**
   * Get stories for a profile
   */
  getStories: (username) => apiFetch(`/stories/${encodeURIComponent(username)}`),

  /**
   * Get highlights list
   */
  getHighlights: (username) => apiFetch(`/highlights/${encodeURIComponent(username)}`),

  /**
   * Get stories inside a highlight
   */
  getHighlightItems: (highlightId) => apiFetch(`/highlights/items/${encodeURIComponent(highlightId)}`),

  /**
   * Trigger a proxy download
   * Returns a blob URL for the file
   */
  download: async (mediaUrl, filename) => {
    const token = localStorage.getItem('mv_token');
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    };

    const response = await fetch(`${API_BASE}/download`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: mediaUrl, filename }),
    });

    if (!response.ok) {
      const data = await response.json();
      throw new APIError(data.error || 'Download failed', response.status);
    }

    const blob = await response.blob();
    const contentDisposition = response.headers.get('Content-Disposition');
    let finalName = filename || 'mediavault_download';
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="(.+)"/);
      if (match) finalName = match[1];
    }

    return { blob, filename: finalName };
  },

  // ─── Auth ──────────────────────────────────────────────────────
  register: (data) => apiFetch('/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  login:    (data) => apiFetch('/auth/login',    { method: 'POST', body: JSON.stringify(data) }),
  getMe:    ()     => apiFetch('/auth/me'),

  // ─── User Data (requires auth) ────────────────────────────────
  getHistory:   ()           => apiFetch('/auth/history'),
  addToHistory: (data)       => apiFetch('/auth/history', { method: 'POST', body: JSON.stringify(data) }),
  getSaved:     ()           => apiFetch('/auth/saved'),
  saveProfile:  (data)       => apiFetch('/auth/saved', { method: 'POST', body: JSON.stringify(data) }),
  unsaveProfile:(username)   => apiFetch(`/auth/saved/${encodeURIComponent(username)}`, { method: 'DELETE' }),

  // ─── Profile Gather ────────────────────────────────────────────
  getFollowers: (username, cursor = null) => {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return apiFetch(`/gather/followers/${encodeURIComponent(username)}${q}`);
  },

  getFollowing: (username, cursor = null) => {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return apiFetch(`/gather/following/${encodeURIComponent(username)}${q}`);
  },

  // ─── YouTube ───────────────────────────────────────────────────
  getYouTubeInfo: (url) => apiFetch(`/youtube/info?url=${encodeURIComponent(url)}`),
  getYouTubeTags: (url) => apiFetch(`/youtube/tools/tags?url=${encodeURIComponent(url)}`),
  getYouTubeFullMetadata: (url) => apiFetch(`/youtube/tools/metadata?url=${encodeURIComponent(url)}`),
  getYouTubeChannelId: (query) => apiFetch(`/youtube/tools/channel-id?query=${encodeURIComponent(query)}`),
  getYouTubeKeywordSuggestions: (q) => apiFetch(`/youtube/tools/suggest?q=${encodeURIComponent(q)}`),

  // ─── Facebook ──────────────────────────────────────────────────
  getFacebookInfo: (url) => apiFetch(`/facebook/info?url=${encodeURIComponent(url)}`),

  downloadFacebook: async (mediaUrl, filename) => {
    const token = localStorage.getItem('mv_token');
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    };

    const response = await fetch(`${API_BASE}/facebook/download`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: mediaUrl, filename }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new APIError(data.error || 'Download failed', response.status);
    }

    const blob = await response.blob();
    const contentDisposition = response.headers.get('Content-Disposition');
    let finalName = filename ? `${filename}.mp4` : `mediavault_fb_${Date.now()}.mp4`;
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="(.+)"/);
      if (match) finalName = match[1];
    }

    return { blob, filename: finalName };
  },

  // ─── Universal Social Media (TikTok, Twitter/X, Pinterest, etc.) ───
  getSocialInfo: (url) => apiFetch(`/social/info?url=${encodeURIComponent(url)}`),

  getSocialDownloadUrl: (url, formatId, type = 'video', title = 'Social_Media') => {
    return `/api/social/download?url=${encodeURIComponent(url)}&formatId=${encodeURIComponent(formatId || '')}&type=${encodeURIComponent(type)}&title=${encodeURIComponent(title)}`;
  },
};

// Export
window.API = API;
window.APIError = APIError;

