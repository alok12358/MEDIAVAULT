/* ═══════════════════════════════════════════════════════════════
   MediaVault — posts.js
   Instagram Post, Photo & Multi-Image Carousel Downloader
   ═══════════════════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  const urlInput      = document.getElementById('post-url-input');
  const getBtn        = document.getElementById('get-post-btn');
  const loadingDiv    = document.getElementById('post-loading');
  const errorDiv      = document.getElementById('post-error');
  const errorMsg      = document.getElementById('post-error-msg');
  const resultDiv     = document.getElementById('post-result');
  const slidesContainer = document.getElementById('carousel-slides-container');
  const thumbsContainer = document.getElementById('carousel-thumbs');
  const prevBtn       = document.getElementById('carousel-prev');
  const nextBtn       = document.getElementById('carousel-next');
  const counterEl     = document.getElementById('carousel-counter');
  const dlCurrentBtn  = document.getElementById('download-current-btn');
  const dlAllBtn      = document.getElementById('download-all-btn');

  let currentPost     = null;
  let activeIndex     = 0;
  let slidesData      = [];

  // Check URL param
  const params = new URLSearchParams(window.location.search);
  if (params.get('url')) {
    urlInput.value = params.get('url');
    fetchPost(params.get('url'));
  }

  getBtn.addEventListener('click', () => doFetch());
  urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') doFetch(); });
  urlInput.addEventListener('paste', () => setTimeout(doFetch, 120));

  function normalizeUrl(input) {
    let u = (input || '').trim();
    if (u.startsWith('//')) u = 'https:' + u;
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function doFetch() {
    const url = normalizeUrl(urlInput.value);
    if (!url) { urlInput.focus(); return; }
    if (!url.includes('instagram.com')) {
      if (window.showToast) window.showToast('Please paste a valid Instagram post link', 'error');
      return;
    }
    history.replaceState({}, '', `?url=${encodeURIComponent(url)}`);
    fetchPost(url);
  }

  async function fetchPost(url) {
    setState('loading');

    try {
      const res = await fetch(`/api/posts/single/info?url=${encodeURIComponent(url)}`);
      const data = await res.json();

      if (!res.ok || !data.success || !data.post) {
        let msg = data.error;
        if (res.status === 429 || data.code === 'RATE_LIMITED') {
          msg = 'Request rate limit reached. Please wait a moment and try again.';
        } else if (res.status === 404 || data.code === 'NOT_FOUND') {
          msg = 'Instagram post not found. The post may have been removed or the account is private.';
        } else if (data.code === 'SCRAPER_FAILED') {
          msg = 'Could not extract this post. Please verify that the post is public and active.';
        }
        throw new Error(msg || 'Failed to fetch Instagram post. Make sure the account is public.');
      }

      currentPost = data.post;
      renderPost(currentPost);
      setState('result');
    } catch (err) {
      errorMsg.textContent = err.message || 'Failed to fetch Instagram post.';
      setState('error');
    }
  }

  function renderPost(post) {
    activeIndex = 0;
    slidesData = [];

    // Check if carousel or single
    if (post.carouselItems && post.carouselItems.length > 0) {
      slidesData = post.carouselItems;
    } else {
      slidesData = [{
        index: 1,
        type: post.type === 'video' ? 'video' : 'image',
        imageUrl: post.imageUrl,
        videoUrl: post.videoUrl,
        downloadUrl: post.downloadUrl,
      }];
    }

    // Build slides
    slidesContainer.innerHTML = '';
    thumbsContainer.innerHTML = '';

    slidesData.forEach((s, idx) => {
      const slide = document.createElement('div');
      slide.className = `carousel-slide ${idx === 0 ? 'active' : ''}`;
      slide.dataset.index = idx;

      if (s.type === 'video' && s.videoUrl) {
        slide.innerHTML = `<video controls playsinline src="${s.videoUrl}" style="max-width:100%; max-height:100%; border-radius:12px;"></video>`;
      } else {
        slide.innerHTML = `<img src="${s.imageUrl || s.downloadUrl}" alt="Slide ${idx + 1}" style="max-width:100%; max-height:100%; border-radius:12px;" />`;
      }
      slidesContainer.appendChild(slide);

      // Thumbs
      if (slidesData.length > 1) {
        const thumb = document.createElement('div');
        thumb.className = `carousel-thumb-item ${idx === 0 ? 'active' : ''}`;
        thumb.innerHTML = `<img src="${s.imageUrl || post.imageUrl}" alt="Thumb ${idx + 1}" />`;
        thumb.addEventListener('click', () => goToSlide(idx));
        thumbsContainer.appendChild(thumb);
      }
    });

    // Toggle multi controls
    const isMulti = slidesData.length > 1;
    prevBtn.classList.toggle('hidden', !isMulti);
    nextBtn.classList.toggle('hidden', !isMulti);
    counterEl.classList.toggle('hidden', !isMulti);
    thumbsContainer.classList.toggle('hidden', !isMulti);
    dlAllBtn.classList.toggle('hidden', !isMulti);

    updateSlideUI();

    // User details
    document.getElementById('post-username').textContent = post.username ? `@${post.username}` : 'Instagram Post';
    document.getElementById('post-fullname').textContent = post.userFullName || 'Public Media';
    document.getElementById('post-caption').textContent  = post.caption || '';
    document.getElementById('post-stats').textContent    = `❤️ ${post.likeCount || 0} • 💬 ${post.commentCount || 0}`;

    const avatar = document.getElementById('post-avatar');
    if (post.userProfilePic) {
      avatar.src = post.userProfilePic;
      avatar.style.display = 'block';
    } else {
      avatar.style.display = 'none';
    }
  }

  function goToSlide(idx) {
    if (idx < 0) idx = slidesData.length - 1;
    if (idx >= slidesData.length) idx = 0;
    activeIndex = idx;

    // Toggle slide classes
    const slides = slidesContainer.querySelectorAll('.carousel-slide');
    slides.forEach((s, i) => s.classList.toggle('active', i === activeIndex));

    // Toggle thumbs
    const thumbs = thumbsContainer.querySelectorAll('.carousel-thumb-item');
    thumbs.forEach((t, i) => t.classList.toggle('active', i === activeIndex));

    updateSlideUI();
  }

  function updateSlideUI() {
    counterEl.textContent = `${activeIndex + 1} / ${slidesData.length}`;
    const current = slidesData[activeIndex];
    const isVideo = current && current.type === 'video';
    dlCurrentBtn.innerHTML = isVideo ? '⬇️ Download Video (With Audio)' : `⬇️ Download Slide ${activeIndex + 1} (HD)`;
  }

  prevBtn.addEventListener('click', () => goToSlide(activeIndex - 1));
  nextBtn.addEventListener('click', () => goToSlide(activeIndex + 1));

  // Single download
  dlCurrentBtn.addEventListener('click', () => {
    const current = slidesData[activeIndex];
    if (!current) return;

    const ext = current.type === 'video' ? 'mp4' : 'jpg';
    const filename = `instagram_${currentPost.username || 'post'}_slide_${activeIndex + 1}.${ext}`;
    
    if (window.DownloadManager) {
      window.DownloadManager.download(current.downloadUrl || current.videoUrl || current.imageUrl, filename);
    } else {
      const a = document.createElement('a');
      a.href = current.downloadUrl || current.videoUrl || current.imageUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  });

  // Download all
  dlAllBtn.addEventListener('click', () => {
    if (window.showToast) window.showToast(`Starting download of ${slidesData.length} items... 🚀`, 'download', 4000);
    slidesData.forEach((s, idx) => {
      setTimeout(() => {
        const ext = s.type === 'video' ? 'mp4' : 'jpg';
        const filename = `instagram_${currentPost.username || 'post'}_${idx + 1}.${ext}`;
        const a = document.createElement('a');
        a.href = s.downloadUrl || s.videoUrl || s.imageUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }, idx * 600);
    });
  });

  function setState(state) {
    if (loadingDiv) loadingDiv.classList.toggle('hidden', state !== 'loading');
    if (errorDiv)   errorDiv.classList.toggle('hidden',   state !== 'error');
    if (resultDiv)  resultDiv.classList.toggle('hidden',  state !== 'result');
    if (getBtn)     getBtn.disabled = state === 'loading';
  }
});
