/* ═══════════════════════════════════════════════════════════════
   MediaVault — youtube-tools.js
   Modular Controller for YouTube Tools Ecosystem
   100% Free, Client-Side Utilities & Safe Backend Interop
   ═══════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  // ─── Shared Utilities ───────────────────────────────────────────
  function cleanStr(str) {
    if (!str || typeof str !== 'string') return '';
    return str.replace(/[\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/g, '').trim();
  }

  function extractVideoId(input) {
    if (!input || typeof input !== 'string') return null;
    const clean = cleanStr(input);
    if (/^[\w-]{11}$/.test(clean)) return clean;

    try {
      if (clean.includes('://') || clean.startsWith('//')) {
        const urlObj = new URL(clean.startsWith('//') ? 'https:' + clean : clean);
        if (urlObj.searchParams.has('v')) {
          const v = urlObj.searchParams.get('v');
          if (/^[\w-]{11}$/.test(v)) return v;
        }
        const segments = urlObj.pathname.split('/').filter(Boolean);
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i].toLowerCase();
          if (['shorts', 'live', 'embed', 'v', 'e'].includes(seg) && segments[i + 1]) {
            const id = segments[i + 1].split(/[?#]/)[0];
            if (/^[\w-]{11}$/.test(id)) return id;
          }
        }
      }
    } catch (_) {}

    const shortMatch = clean.match(/youtu\.be\/([\w-]{11})/i);
    if (shortMatch) return shortMatch[1];

    const standardMatch = clean.match(/(?:youtube\.com|youtube-nocookie\.com)\/(?:(?:watch\?[^#\s"']*?[?&]v=|watch\?v=|shorts\/|live\/|embed\/|v\/))([\w-]{11})/i);
    if (standardMatch) return standardMatch[1];

    return null;
  }

  function cleanTrackingParams(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return '';
    const clean = cleanStr(urlStr);
    try {
      const fullUrl = clean.startsWith('http') ? clean : 'https://' + clean;
      const parsed = new URL(fullUrl);
      const trackingParams = ['si', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'feature', 'fbclid', 'igsh', 'gclid', 'ref'];
      trackingParams.forEach(p => parsed.searchParams.delete(p));
      return parsed.toString();
    } catch (_) {
      return clean.replace(/([?&])(si|utm_[a-z]+|feature|fbclid|igsh)=[^&]+/gi, '').replace(/\?&/, '?').replace(/[?&]$/, '');
    }
  }

  function copyToClipboard(text, btnElement, successMsg = 'Copied to clipboard!') {
    if (!navigator.clipboard) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        triggerCopyFeedback(btnElement, successMsg);
      } catch (_) {
        if (window.showToast) window.showToast('Could not copy automatically. Please copy manually.', 'error');
      }
      document.body.removeChild(ta);
      return;
    }

    navigator.clipboard.writeText(text).then(() => {
      triggerCopyFeedback(btnElement, successMsg);
    }).catch(() => {
      if (window.showToast) window.showToast('Copy failed. Please copy manually.', 'error');
    });
  }

  function triggerCopyFeedback(btnElement, successMsg) {
    if (window.showToast) window.showToast(successMsg, 'success', 2500);
    if (btnElement) {
      const originalHtml = btnElement.dataset.origHtml || btnElement.innerHTML;
      btnElement.dataset.origHtml = originalHtml;
      btnElement.innerHTML = '✓ Copied!';
      btnElement.classList.add('btn-copied');
      setTimeout(() => {
        btnElement.innerHTML = originalHtml;
        btnElement.classList.remove('btn-copied');
      }, 2000);
    }
  }

  function formatNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '0';
    return Number(num).toLocaleString('en-US');
  }

  function formatDurationSec(sec) {
    const s = parseInt(sec, 10);
    if (isNaN(s) || s <= 0) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const remS = s % 60;
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${remS.toString().padStart(2, '0')}`;
    }
    return `${m}:${remS.toString().padStart(2, '0')}`;
  }

  function bindPasteButton(inputEl, btnEl, onPasteCallback) {
    if (!btnEl || !inputEl) return;
    btnEl.addEventListener('click', async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          const text = await navigator.clipboard.readText();
          if (text) {
            inputEl.value = text.trim();
            if (onPasteCallback) onPasteCallback(text.trim());
          }
        }
      } catch (_) {
        inputEl.focus();
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // 1. THUMBNAIL DOWNLOADER
  // ═══════════════════════════════════════════════════════════════
  function initThumbnailDownloader() {
    const input = document.getElementById('thumb-url-input');
    const fetchBtn = document.getElementById('thumb-fetch-btn');
    const pasteBtn = document.querySelector('.btn-paste');
    const resultSec = document.getElementById('thumb-result-section');
    const errorSec = document.getElementById('thumb-error-section');
    const errorMsg = document.getElementById('thumb-error-msg');
    const previewGrid = document.getElementById('thumb-grid');

    if (!input || !fetchBtn) return;

    bindPasteButton(input, pasteBtn, () => processInput());
    fetchBtn.addEventListener('click', () => processInput());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') processInput(); });

    // Auto-check URL query parameter
    const params = new URLSearchParams(window.location.search);
    if (params.has('url')) {
      input.value = params.get('url');
      processInput();
    }

    function processInput() {
      const val = input.value.trim();
      const videoId = extractVideoId(val);

      if (!videoId) {
        showError('Please enter a valid YouTube video link or 11-character video ID.');
        return;
      }

      hideError();
      if (resultSec) resultSec.classList.remove('hidden');

      const qualities = [
        { label: 'Max HD (1080p / 720p)', quality: 'maxresdefault', width: 1280, height: 720, badge: 'Highest Quality' },
        { label: 'High Quality (HQ)', quality: 'hqdefault', width: 480, height: 360, badge: 'Standard HQ' },
        { label: 'Medium Quality (MQ)', quality: 'mqdefault', width: 320, height: 180, badge: 'Compact' },
        { label: 'Default Thumbnail', quality: 'default', width: 120, height: 90, badge: 'Small' },
      ];

      if (previewGrid) {
        previewGrid.innerHTML = '';
        qualities.forEach(q => {
          const imgUrl = `https://i.ytimg.com/vi/${videoId}/${q.quality}.jpg`;
          const dlUrl = `/api/youtube/thumbnail?videoId=${videoId}&quality=${q.quality}`;

          const card = document.createElement('div');
          card.className = 'thumb-card';
          card.innerHTML = `
            <div class="thumb-card-header">
              <span class="thumb-quality-title">${q.label}</span>
              <span class="badge badge-primary">${q.badge}</span>
            </div>
            <div class="thumb-preview-wrap">
              <img src="${imgUrl}" alt="YouTube Thumbnail ${q.label}" loading="lazy" class="thumb-img" id="img-${q.quality}" onerror="this.onerror=null; this.src='https://i.ytimg.com/vi/${videoId}/hqdefault.jpg';" />
            </div>
            <div class="thumb-card-meta">
              <span>Resolution: ~${q.width}×${q.height}</span>
              <span>Format: JPG</span>
            </div>
            <div class="thumb-card-actions">
              <a href="${dlUrl}" class="btn btn-primary btn-sm w-full" download="thumbnail_${videoId}_${q.quality}.jpg">⬇️ Download JPG</a>
              <button class="btn btn-outline btn-sm w-full copy-thumb-url" data-url="${imgUrl}">📋 Copy Image Link</button>
            </div>
          `;
          previewGrid.appendChild(card);
        });

        // Bind copy buttons
        previewGrid.querySelectorAll('.copy-thumb-url').forEach(btn => {
          btn.addEventListener('click', () => {
            copyToClipboard(btn.dataset.url, btn, 'Thumbnail URL copied!');
          });
        });
      }
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 2. TAG EXTRACTOR
  // ═══════════════════════════════════════════════════════════════
  function initTagExtractor() {
    const input = document.getElementById('tag-url-input');
    const fetchBtn = document.getElementById('tag-fetch-btn');
    const pasteBtn = document.querySelector('.btn-paste');
    const loadingDiv = document.getElementById('tag-loading');
    const errorSec = document.getElementById('tag-error-section');
    const errorMsg = document.getElementById('tag-error-msg');
    const resultSec = document.getElementById('tag-result-section');
    const tagListDiv = document.getElementById('tag-pills-list');
    const tagCountEl = document.getElementById('tag-count');
    const videoTitleEl = document.getElementById('tag-video-title');
    const videoChannelEl = document.getElementById('tag-video-channel');
    const copyAllCommaBtn = document.getElementById('copy-tags-comma');
    const copyAllLinesBtn = document.getElementById('copy-tags-lines');

    if (!input || !fetchBtn) return;

    bindPasteButton(input, pasteBtn, () => fetchTags());
    fetchBtn.addEventListener('click', () => fetchTags());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchTags(); });

    let currentTags = [];

    async function fetchTags() {
      const val = input.value.trim();
      const videoId = extractVideoId(val);

      if (!videoId) {
        showError('Please enter a valid YouTube video or Shorts link.');
        return;
      }

      setLoading(true);
      hideError();

      try {
        const canonical = `https://www.youtube.com/watch?v=${videoId}`;
        const res = await fetch(`/api/youtube/tools/tags?url=${encodeURIComponent(canonical)}`);
        const data = await res.json();

        setLoading(false);

        if (!res.ok || !data.success) {
          showError(data.error || 'Could not extract tags for this video.');
          return;
        }

        currentTags = data.tags || [];
        if (resultSec) resultSec.classList.remove('hidden');

        if (videoTitleEl) videoTitleEl.textContent = data.title || 'YouTube Video';
        if (videoChannelEl) videoChannelEl.textContent = `Channel: ${data.channel || 'Creator'}`;
        if (tagCountEl) tagCountEl.textContent = `${currentTags.length} tag${currentTags.length === 1 ? '' : 's'} found`;

        if (tagListDiv) {
          tagListDiv.innerHTML = '';
          if (currentTags.length === 0) {
            tagListDiv.innerHTML = `
              <div class="empty-state-notice">
                <span class="notice-icon">ℹ️</span>
                <p><b>No tags were found for this video.</b></p>
                <p class="notice-sub">The creator did not specify meta tags for this upload. Modern YouTube algorithm prioritizes titles, descriptions, and viewer behavior over hidden tags.</p>
              </div>
            `;
            if (copyAllCommaBtn) copyAllCommaBtn.style.display = 'none';
            if (copyAllLinesBtn) copyAllLinesBtn.style.display = 'none';
          } else {
            if (copyAllCommaBtn) copyAllCommaBtn.style.display = 'inline-flex';
            if (copyAllLinesBtn) copyAllLinesBtn.style.display = 'inline-flex';

            currentTags.forEach(tag => {
              const pill = document.createElement('button');
              pill.className = 'tag-pill';
              pill.title = 'Click to copy this tag';
              pill.innerHTML = `<span>#${escapeHtml(tag)}</span> <span class="tag-copy-icon">📋</span>`;
              pill.addEventListener('click', () => {
                copyToClipboard(tag, pill, `Copied "${tag}"!`);
              });
              tagListDiv.appendChild(pill);
            });
          }
        }
      } catch (err) {
        setLoading(false);
        showError('Network error. Failed to reach verification server. Please try again.');
      }
    }

    if (copyAllCommaBtn) {
      copyAllCommaBtn.addEventListener('click', () => {
        if (currentTags.length) {
          copyToClipboard(currentTags.join(', '), copyAllCommaBtn, 'All tags copied (comma-separated)!');
        }
      });
    }

    if (copyAllLinesBtn) {
      copyAllLinesBtn.addEventListener('click', () => {
        if (currentTags.length) {
          copyToClipboard(currentTags.join('\n'), copyAllLinesBtn, 'All tags copied (one per line)!');
        }
      });
    }

    function setLoading(isLoading) {
      if (loadingDiv) loadingDiv.classList.toggle('hidden', !isLoading);
      if (resultSec && isLoading) resultSec.classList.add('hidden');
      if (fetchBtn) fetchBtn.disabled = isLoading;
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 3. METADATA VIEWER
  // ═══════════════════════════════════════════════════════════════
  function initMetadataViewer() {
    const input = document.getElementById('meta-url-input');
    const fetchBtn = document.getElementById('meta-fetch-btn');
    const pasteBtn = document.querySelector('.btn-paste');
    const loadingDiv = document.getElementById('meta-loading');
    const errorSec = document.getElementById('meta-error-section');
    const errorMsg = document.getElementById('meta-error-msg');
    const resultSec = document.getElementById('meta-result-section');

    if (!input || !fetchBtn) return;

    bindPasteButton(input, pasteBtn, () => fetchMetadata());
    fetchBtn.addEventListener('click', () => fetchMetadata());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchMetadata(); });

    async function fetchMetadata() {
      const val = input.value.trim();
      const videoId = extractVideoId(val);

      if (!videoId) {
        showError('Please enter a valid YouTube video or Shorts link.');
        return;
      }

      setLoading(true);
      hideError();

      try {
        const canonical = `https://www.youtube.com/watch?v=${videoId}`;
        const res = await fetch(`/api/youtube/tools/metadata?url=${encodeURIComponent(canonical)}`);
        const data = await res.json();

        setLoading(false);

        if (!res.ok || !data.success) {
          showError(data.error || 'Could not retrieve metadata for this video.');
          return;
        }

        renderMetadata(data.metadata);
      } catch (err) {
        setLoading(false);
        showError('Failed to fetch video metadata. Please check connection and try again.');
      }
    }

    function renderMetadata(m) {
      if (!m || !resultSec) return;
      resultSec.classList.remove('hidden');

      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val || 'Not available';
      };

      setVal('meta-title', m.title);
      setVal('meta-channel', m.channel);
      setVal('meta-channel-id', m.channelId);
      setVal('meta-video-id', m.videoId);
      setVal('meta-views', typeof m.viewCount === 'number' ? formatNumber(m.viewCount) : m.viewCount);
      setVal('meta-duration', m.durationFormatted || (m.duration ? formatDurationSec(m.duration) : 'Not available'));
      setVal('meta-upload-date', m.uploadDate ? m.uploadDate.replace('T', ' ').split('.')[0] : 'Not available');
      setVal('meta-category', Array.isArray(m.categories) ? m.categories.join(', ') : 'Not available');

      const thumbEl = document.getElementById('meta-thumb');
      if (thumbEl && m.videoId) {
        thumbEl.src = `https://i.ytimg.com/vi/${m.videoId}/hqdefault.jpg`;
      }

      const descEl = document.getElementById('meta-description');
      if (descEl) {
        descEl.textContent = m.description || 'Not available';
      }

      const tagsContainer = document.getElementById('meta-tags-container');
      if (tagsContainer) {
        tagsContainer.innerHTML = '';
        if (Array.isArray(m.tags) && m.tags.length > 0) {
          m.tags.forEach(t => {
            const span = document.createElement('span');
            span.className = 'tag-pill';
            span.textContent = `#${t}`;
            tagsContainer.appendChild(span);
          });
        } else {
          tagsContainer.innerHTML = '<span style="color:var(--text-muted);font-size:13px">No tags specified by creator.</span>';
        }
      }

      // Bind copy buttons
      resultSec.querySelectorAll('.btn-copy-meta').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.target;
          const targetEl = document.getElementById(targetId);
          if (targetEl) {
            copyToClipboard(targetEl.textContent, btn, 'Copied!');
          }
        });
      });
    }

    function setLoading(isLoading) {
      if (loadingDiv) loadingDiv.classList.toggle('hidden', !isLoading);
      if (resultSec && isLoading) resultSec.classList.add('hidden');
      if (fetchBtn) fetchBtn.disabled = isLoading;
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 4. KEYWORD FINDER
  // ═══════════════════════════════════════════════════════════════
  function initKeywordFinder() {
    const input = document.getElementById('kw-input');
    const searchBtn = document.getElementById('kw-search-btn');
    const loadingDiv = document.getElementById('kw-loading');
    const errorSec = document.getElementById('kw-error-section');
    const errorMsg = document.getElementById('kw-error-msg');
    const resultSec = document.getElementById('kw-result-section');
    const kwList = document.getElementById('kw-results-list');
    const kwCount = document.getElementById('kw-count');
    const copyAllBtn = document.getElementById('copy-all-keywords');

    if (!input || !searchBtn) return;

    searchBtn.addEventListener('click', () => runSearch());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });

    let currentKeywords = [];

    async function runSearch() {
      const q = input.value.trim();
      if (!q) {
        showError('Please enter a seed keyword or topic to search.');
        return;
      }

      setLoading(true);
      hideError();

      try {
        const res = await fetch(`/api/youtube/tools/suggest?q=${encodeURIComponent(q)}`);
        const data = await res.json();

        setLoading(false);

        if (!res.ok || !data.success) {
          showError(data.error || 'Could not fetch keyword suggestions.');
          return;
        }

        currentKeywords = data.suggestions || [];
        if (resultSec) resultSec.classList.remove('hidden');

        if (kwCount) {
          kwCount.textContent = `${currentKeywords.length} YouTube search suggestion${currentKeywords.length === 1 ? '' : 's'} for "${escapeHtml(q)}"`;
        }

        if (kwList) {
          kwList.innerHTML = '';
          if (currentKeywords.length === 0) {
            kwList.innerHTML = `
              <div class="empty-state-notice">
                <p>No search suggestions found for this query. Try a broader search term.</p>
              </div>
            `;
          } else {
            currentKeywords.forEach((kw, idx) => {
              const row = document.createElement('div');
              row.className = 'kw-row';
              row.innerHTML = `
                <div class="kw-text">
                  <span class="kw-rank">#${idx + 1}</span>
                  <span class="kw-term">${escapeHtml(kw)}</span>
                </div>
                <div class="kw-actions">
                  <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(kw)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-xs" title="Verify on YouTube">▶️ Search YouTube</a>
                  <button class="btn btn-primary btn-xs copy-single-kw" data-kw="${escapeHtml(kw)}">📋 Copy</button>
                </div>
              `;
              kwList.appendChild(row);
            });

            kwList.querySelectorAll('.copy-single-kw').forEach(btn => {
              btn.addEventListener('click', () => {
                copyToClipboard(btn.dataset.kw, btn, 'Keyword copied!');
              });
            });
          }
        }
      } catch (err) {
        setLoading(false);
        showError('Failed to fetch suggestions. Please check connection and try again.');
      }
    }

    if (copyAllBtn) {
      copyAllBtn.addEventListener('click', () => {
        if (currentKeywords.length) {
          copyToClipboard(currentKeywords.join('\n'), copyAllBtn, 'All keywords copied to clipboard!');
        }
      });
    }

    function setLoading(isLoading) {
      if (loadingDiv) loadingDiv.classList.toggle('hidden', !isLoading);
      if (resultSec && isLoading) resultSec.classList.add('hidden');
      if (searchBtn) searchBtn.disabled = isLoading;
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 5. TITLE GENERATOR
  // ═══════════════════════════════════════════════════════════════
  function initTitleGenerator() {
    const topicInput = document.getElementById('title-topic-input');
    const keywordInput = document.getElementById('title-keyword-input');
    const audienceInput = document.getElementById('title-audience-input');
    const generateBtn = document.getElementById('generate-titles-btn');
    const titlesGrid = document.getElementById('titles-output-grid');
    const resultSec = document.getElementById('title-result-section');

    if (!topicInput || !generateBtn) return;

    generateBtn.addEventListener('click', () => generateTitles());

    function generateTitles() {
      const topic = topicInput.value.trim();
      const kw = (keywordInput ? keywordInput.value.trim() : '') || topic;
      const audience = (audienceInput ? audienceInput.value.trim() : '') || 'Beginners';

      if (!topic) {
        if (window.showToast) window.showToast('Please enter your video topic first.', 'error');
        topicInput.focus();
        return;
      }

      const templates = [
        // How-To & Tutorials
        { category: 'Tutorial', title: `How to ${topic} (Step-by-Step for ${audience})` },
        { category: 'Tutorial', title: `How to Master ${topic} in 10 Minutes` },
        { category: 'Tutorial', title: `The Only ${kw} Tutorial You Will Ever Need` },
        { category: 'Tutorial', title: `How I Learned ${topic} in 7 Days (${audience} Guide)` },

        // List & Best-of
        { category: 'List', title: `Top 5 ${topic} Mistakes Everyone Makes (And How to Fix Them)` },
        { category: 'List', title: `7 Insane ${kw} Tricks You Probably Don't Know` },
        { category: 'List', title: `10 ${topic} Secrets Pros Don't Want You to Know` },
        { category: 'List', title: `The 5 Best Ways to Approach ${kw} This Year` },

        // Curiosity & Analysis
        { category: 'Curiosity', title: `Why Nobody Is Talking About This ${topic} Secret` },
        { category: 'Curiosity', title: `What Happens When You Try ${kw} for 30 Days?` },
        { category: 'Curiosity', title: `Is ${topic} Still Worth It? (Honest Review)` },
        { category: 'Curiosity', title: `I Tested Every ${kw} Method — Here Is What Actually Works` },

        // Beginner & Educational
        { category: 'Beginner', title: `${topic} Explained in 5 Minutes (Even a Kid Could Understand)` },
        { category: 'Beginner', title: `Complete ${kw} Roadmap for ${audience}` },
        { category: 'Beginner', title: `Stop Doing ${topic} the Hard Way — Do This Instead` },
        { category: 'Beginner', title: `${topic} 101: Everything You Need to Know Before Starting` },

        // Shorts & High CTR
        { category: 'Shorts', title: `Never Do This When You ${topic}! #Shorts` },
        { category: 'Shorts', title: `The #1 Secret to ${kw} in 30 Seconds` },
        { category: 'Shorts', title: `Before You Try ${topic}, Watch This!` },
        { category: 'Shorts', title: `This One ${kw} Hack Changes Everything 🔥` },
      ];

      if (resultSec) resultSec.classList.remove('hidden');

      if (titlesGrid) {
        titlesGrid.innerHTML = '';
        templates.forEach(t => {
          const card = document.createElement('div');
          card.className = 'generated-title-card';
          const charCount = t.title.length;
          const isOptimal = charCount >= 45 && charCount <= 70;

          card.innerHTML = `
            <div class="title-card-top">
              <span class="badge badge-outline">${t.category}</span>
              <span class="char-count-badge ${isOptimal ? 'optimal' : ''}">${charCount} chars ${isOptimal ? '• Optimal CTR' : ''}</span>
            </div>
            <div class="title-card-text">${escapeHtml(t.title)}</div>
            <div class="title-card-bottom">
              <button class="btn btn-outline btn-xs copy-title-btn" data-title="${escapeHtml(t.title)}">📋 Copy Title</button>
            </div>
          `;
          titlesGrid.appendChild(card);
        });

        titlesGrid.querySelectorAll('.copy-title-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            copyToClipboard(btn.dataset.title, btn, 'Title copied!');
          });
        });

        if (window.showToast) window.showToast('20 original title suggestions generated!', 'success');
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 6. DESCRIPTION GENERATOR
  // ═══════════════════════════════════════════════════════════════
  function initDescriptionGenerator() {
    const titleInput = document.getElementById('desc-title-input');
    const topicInput = document.getElementById('desc-topic-input');
    const kwInput = document.getElementById('desc-kw-input');
    const ctaSelect = document.getElementById('desc-cta-select');
    const linksInput = document.getElementById('desc-links-input');
    const generateBtn = document.getElementById('generate-desc-btn');
    const resultSec = document.getElementById('desc-result-section');
    const outputArea = document.getElementById('desc-output-text');
    const copyBtn = document.getElementById('copy-desc-btn');
    const charCountEl = document.getElementById('desc-char-count');

    if (!titleInput || !generateBtn || !outputArea) return;

    generateBtn.addEventListener('click', () => generateDescription());

    function generateDescription() {
      const title = titleInput.value.trim() || 'My YouTube Video';
      const topic = topicInput ? topicInput.value.trim() : '';
      const keywords = kwInput ? kwInput.value.trim() : '';
      const cta = ctaSelect ? ctaSelect.value : 'subscribe';
      const customLinks = linksInput ? linksInput.value.trim() : '';

      const kwList = keywords ? keywords.split(',').map(s => s.trim()).filter(Boolean) : [];
      const hashtagStr = kwList.slice(0, 4).map(k => `#${k.replace(/\s+/g, '')}`).join(' ') || `#${topic.replace(/\s+/g, '') || 'YouTube'}`;

      let ctaText = '';
      if (cta === 'subscribe') {
        ctaText = '🔔 Subscribe to the channel for weekly in-depth tutorials and updates!\n👍 If this video helped you, please leave a LIKE and share with a friend.';
      } else if (cta === 'website') {
        ctaText = '🌐 Visit our website for complete tools, resources & guides:\n👉 https://mediavault.social';
      } else if (cta === 'community') {
        ctaText = '💬 Join our creator community in the comments below! Let us know your questions.';
      } else {
        ctaText = '🔔 Subscribe & turn on notifications so you never miss an upload!';
      }

      const descriptionParts = [
        `📌 In this video: ${title}`,
        '',
        `We break down everything you need to know about ${topic || 'this topic'}.${kwList.length ? ` Key points covered include ${kwList.join(', ')}.` : ''}`,
        '',
        '⏱️ TIMESTAMPS / CHAPTERS:',
        '0:00 - Introduction & Overview',
        '0:45 - Key Concept Explained',
        '2:30 - Step-by-Step Walkthrough',
        '5:15 - Common Mistakes to Avoid',
        '7:40 - Summary & Next Steps',
        '',
        '🔗 HELPFUL RESOURCES & LINKS:',
        customLinks ? customLinks : '• Recommended Tools: https://mediavault.social\n• Official Guides: https://mediavault.social/blog',
        '',
        ctaText,
        '',
        '🏷️ TOPIC HASHTAGS:',
        `${hashtagStr} #MediaVault #CreatorTips`,
        '',
        '⚖️ DISCLAIMER:',
        'All clips, audio tracks, and trademarks referenced belong to their respective copyright holders. This content is produced for educational and informational purposes under Fair Use guidelines.',
      ];

      const fullDesc = descriptionParts.join('\n');
      outputArea.value = fullDesc;

      if (resultSec) resultSec.classList.remove('hidden');
      updateCharCount();
      if (window.showToast) window.showToast('Structured YouTube description generated!', 'success');
    }

    outputArea.addEventListener('input', () => updateCharCount());

    function updateCharCount() {
      if (charCountEl) {
        const len = outputArea.value.length;
        charCountEl.textContent = `${len} / 5,000 characters (${len <= 5000 ? 'Valid' : 'Exceeds YouTube limit!'})`;
        charCountEl.style.color = len <= 5000 ? 'var(--text-muted)' : '#ef4444';
      }
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        copyToClipboard(outputArea.value, copyBtn, 'Description copied to clipboard!');
      });
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 7. MONEY CALCULATOR
  // ═══════════════════════════════════════════════════════════════
  function initMoneyCalculator() {
    const viewsSlider = document.getElementById('calc-views-slider');
    const viewsInput = document.getElementById('calc-views-input');
    const cpmSlider = document.getElementById('calc-cpm-slider');
    const cpmInput = document.getElementById('calc-cpm-input');
    const monetizedSlider = document.getElementById('calc-monetized-slider');
    const monetizedInput = document.getElementById('calc-monetized-input');

    const dailyRevEl = document.getElementById('calc-daily-rev');
    const monthlyRevEl = document.getElementById('calc-monthly-rev');
    const yearlyRevEl = document.getElementById('calc-yearly-rev');

    const urlInput = document.getElementById('calc-url-input');
    const urlFetchBtn = document.getElementById('calc-url-btn');

    if (!viewsSlider || !viewsInput || !cpmSlider) return;

    function syncAndRecalc(fromSlider, sliderEl, inputEl) {
      if (fromSlider) {
        inputEl.value = sliderEl.value;
      } else {
        sliderEl.value = inputEl.value;
      }
      calculateRevenue();
    }

    viewsSlider.addEventListener('input', () => syncAndRecalc(true, viewsSlider, viewsInput));
    viewsInput.addEventListener('input', () => syncAndRecalc(false, viewsSlider, viewsInput));

    cpmSlider.addEventListener('input', () => syncAndRecalc(true, cpmSlider, cpmInput));
    cpmInput.addEventListener('input', () => syncAndRecalc(false, cpmSlider, cpmInput));

    if (monetizedSlider && monetizedInput) {
      monetizedSlider.addEventListener('input', () => syncAndRecalc(true, monetizedSlider, monetizedInput));
      monetizedInput.addEventListener('input', () => syncAndRecalc(false, monetizedSlider, monetizedInput));
    }

    // Niche presets
    document.querySelectorAll('.btn-cpm-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const val = parseFloat(btn.dataset.cpm);
        if (!isNaN(val)) {
          cpmSlider.value = val;
          cpmInput.value = val.toFixed(2);
          calculateRevenue();
        }
      });
    });

    // Optional URL fetcher
    if (urlFetchBtn && urlInput) {
      const handleLoadViews = async () => {
        const val = urlInput.value.trim();
        const vid = extractVideoId(val);
        if (!vid) {
          if (window.showToast) window.showToast('Please enter a valid YouTube video link', 'error');
          return;
        }

        urlFetchBtn.disabled = true;
        urlFetchBtn.textContent = 'Fetching...';

        try {
          const canonical = `https://www.youtube.com/watch?v=${vid}`;
          const res = await fetch(`/api/youtube/tools/metadata?url=${encodeURIComponent(canonical)}`);
          const data = await res.json();

          if (res.ok && data.success && data.metadata) {
            const rawViews = data.metadata.viewCount;
            const v = typeof rawViews === 'number' ? rawViews : parseInt(rawViews, 10);

            if (!isNaN(v) && v > 0) {
              if (viewsInput.max && v > parseInt(viewsInput.max, 10)) {
                viewsInput.max = v;
              }
              viewsInput.value = v;
              viewsSlider.value = Math.min(v, parseInt(viewsSlider.max, 10));
              calculateRevenue();
              if (window.showToast) window.showToast(`Loaded ${formatNumber(v)} views from video!`, 'success');
            } else {
              if (window.showToast) window.showToast('No public view count available for this video', 'warning');
            }
          } else {
            if (window.showToast) window.showToast(data.error || 'Could not retrieve video views', 'error');
          }
        } catch (_) {
          if (window.showToast) window.showToast('Failed to fetch video views. Please check connection.', 'error');
        } finally {
          urlFetchBtn.disabled = false;
          urlFetchBtn.textContent = 'Load Views';
        }
      };

      urlFetchBtn.addEventListener('click', handleLoadViews);
      urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleLoadViews();
        }
      });
    }

    function calculateRevenue() {
      const views = parseFloat(viewsInput.value) || 0;
      const cpm = parseFloat(cpmInput.value) || 0;
      const monetizedPct = monetizedInput ? (parseFloat(monetizedInput.value) || 60) : 60;

      // Formula: (Views * (Monetized % / 100) / 1,000) * RPM
      // YouTube creator typically receives ~55% of gross AdSense CPM (net RPM)
      const effectiveRPM = cpm * 0.55;
      const monetizedViews = views * (monetizedPct / 100);
      const dailyEst = (monetizedViews / 1000) * effectiveRPM;
      const monthlyEst = dailyEst * 30.41;
      const yearlyEst = dailyEst * 365.25;

      const fmtCurrency = (amt) => {
        if (amt < 1000) return `$${amt.toFixed(2)}`;
        if (amt < 1000000) return `$${amt.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
        return `$${(amt / 1000000).toFixed(2)}M`;
      };

      if (dailyRevEl) dailyRevEl.textContent = fmtCurrency(dailyEst);
      if (monthlyRevEl) monthlyRevEl.textContent = fmtCurrency(monthlyEst);
      if (yearlyRevEl) yearlyRevEl.textContent = fmtCurrency(yearlyEst);
    }

    calculateRevenue();
  }

  // ═══════════════════════════════════════════════════════════════
  // 8. CHANNEL ID FINDER
  // ═══════════════════════════════════════════════════════════════
  function initChannelIdFinder() {
    const input = document.getElementById('channel-input');
    const findBtn = document.getElementById('channel-find-btn');
    const pasteBtn = document.querySelector('.btn-paste');
    const loadingDiv = document.getElementById('channel-loading');
    const errorSec = document.getElementById('channel-error-section');
    const errorMsg = document.getElementById('channel-error-msg');
    const resultSec = document.getElementById('channel-result-section');

    const idOut = document.getElementById('out-channel-id');
    const urlOut = document.getElementById('out-channel-url');
    const handleOut = document.getElementById('out-channel-handle');
    const titleOut = document.getElementById('out-channel-title');

    if (!input || !findBtn) return;

    bindPasteButton(input, pasteBtn, () => resolveChannel());
    findBtn.addEventListener('click', () => resolveChannel());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') resolveChannel(); });

    async function resolveChannel() {
      const q = input.value.trim();
      if (!q) {
        showError('Please enter a YouTube channel handle (@username), channel link, or video URL.');
        return;
      }

      setLoading(true);
      hideError();

      try {
        const res = await fetch(`/api/youtube/tools/channel-id?query=${encodeURIComponent(q)}`);
        const data = await res.json();

        setLoading(false);

        if (!res.ok || !data.success) {
          showError(data.error || 'Could not resolve channel ID. Ensure the channel is public.');
          return;
        }

        if (resultSec) resultSec.classList.remove('hidden');

        if (idOut) idOut.textContent = data.channelId;
        if (urlOut) {
          urlOut.textContent = data.channelUrl;
          urlOut.href = data.channelUrl;
        }
        if (handleOut) handleOut.textContent = data.handle || 'Not specified';
        if (titleOut) titleOut.textContent = data.channelTitle || 'YouTube Channel';

        // Bind copy buttons
        resultSec.querySelectorAll('.btn-copy-channel').forEach(btn => {
          btn.addEventListener('click', () => {
            const targetId = btn.dataset.target;
            const targetEl = document.getElementById(targetId);
            if (targetEl) {
              copyToClipboard(targetEl.textContent, btn, 'Copied!');
            }
          });
        });
      } catch (err) {
        setLoading(false);
        showError('Network error while resolving channel ID. Please try again.');
      }
    }

    function setLoading(isLoading) {
      if (loadingDiv) loadingDiv.classList.toggle('hidden', !isLoading);
      if (resultSec && isLoading) resultSec.classList.add('hidden');
      if (findBtn) findBtn.disabled = isLoading;
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 9. LINK VIEWER & CONVERTER
  // ═══════════════════════════════════════════════════════════════
  function initLinkViewer() {
    const input = document.getElementById('link-url-input');
    const parseBtn = document.getElementById('link-parse-btn');
    const pasteBtn = document.querySelector('.btn-paste');
    const resultSec = document.getElementById('link-result-section');
    const errorSec = document.getElementById('link-error-section');
    const errorMsg = document.getElementById('link-error-msg');

    if (!input || !parseBtn) return;

    bindPasteButton(input, pasteBtn, () => parseLink());
    parseBtn.addEventListener('click', () => parseLink());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') parseLink(); });

    function parseLink() {
      const raw = input.value.trim();
      const videoId = extractVideoId(raw);

      if (!videoId) {
        showError('Please enter a valid YouTube video, Shorts, or youtu.be link.');
        return;
      }

      hideError();
      if (resultSec) resultSec.classList.remove('hidden');

      // Detect timestamp if present (e.g. ?t=120 or &t=2m15s)
      let timestamp = null;
      try {
        const urlObj = new URL(raw.startsWith('http') ? raw : 'https://' + raw);
        if (urlObj.searchParams.has('t')) timestamp = urlObj.searchParams.get('t');
      } catch (_) {
        const m = raw.match(/[?&]t=([0-9a-z]+)/i);
        if (m) timestamp = m[1];
      }

      const standardWatch = `https://www.youtube.com/watch?v=${videoId}`;
      const shortUrl = `https://youtu.be/${videoId}`;
      const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}`;
      const shortsUrl = `https://www.youtube.com/shorts/${videoId}`;
      const iframeCode = `<iframe width="560" height="315" src="${embedUrl}" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
      const cleanInput = cleanTrackingParams(raw);
      const timestampUrl = timestamp ? `https://www.youtube.com/watch?v=${videoId}&t=${timestamp}` : null;

      const setLink = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val || 'N/A';
      };

      setLink('link-video-id', videoId);
      setLink('link-clean-url', cleanInput);
      setLink('link-watch-url', standardWatch);
      setLink('link-short-url', shortUrl);
      setLink('link-shorts-url', shortsUrl);
      setLink('link-embed-url', embedUrl);
      setLink('link-iframe-code', iframeCode);

      const tsRow = document.getElementById('link-timestamp-row');
      if (tsRow) {
        if (timestampUrl) {
          tsRow.style.display = 'flex';
          setLink('link-timestamp-url', timestampUrl);
        } else {
          tsRow.style.display = 'none';
        }
      }

      resultSec.querySelectorAll('.btn-copy-link').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.target;
          const targetEl = document.getElementById(targetId);
          if (targetEl) {
            copyToClipboard(targetEl.textContent, btn, 'Copied!');
          }
        });
      });
    }

    function showError(msg) {
      if (errorMsg) errorMsg.textContent = msg;
      if (errorSec) errorSec.classList.remove('hidden');
      if (resultSec) resultSec.classList.add('hidden');
    }

    function hideError() {
      if (errorSec) errorSec.classList.add('hidden');
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // ─── Auto-Boot Based on Active Page ─────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    initThumbnailDownloader();
    initTagExtractor();
    initMetadataViewer();
    initKeywordFinder();
    initTitleGenerator();
    initDescriptionGenerator();
    initMoneyCalculator();
    initChannelIdFinder();
    initLinkViewer();
  });
})();
