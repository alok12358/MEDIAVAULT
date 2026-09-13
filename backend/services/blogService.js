const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_DIR = path.join(__dirname, '..', 'data');
const POSTS_FILE = path.join(DATA_DIR, 'blog_posts.json');
const CATEGORIES_FILE = path.join(DATA_DIR, 'blog_categories.json');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/**
 * Helper: Generate SEO URL Slug
 */
function slugify(text) {
  return String(text || '')
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')           // Replace spaces with -
    .replace(/[^\w\-]+/g, '')       // Remove all non-word chars
    .replace(/\-\-+/g, '-')         // Replace multiple - with single -
    .replace(/^-+/, '')             // Trim - from start of text
    .replace(/-+$/, '');            // Trim - from end of text
}

/**
 * Helper: Calculate Read Time in minutes
 */
function calculateReadTime(text) {
  if (!text) return '2 min read';
  const cleanText = text.replace(/<[^>]*>/g, ' ');
  const words = cleanText.trim().split(/\s+/).length;
  const minutes = Math.max(1, Math.ceil(words / 200));
  return `${minutes} min read`;
}

class BlogService {
  constructor() {
    this.postsCache = null;
    this.categoriesCache = null;
    this.loadData();
  }

  normalizePost(post) {
    if (!post) return post;
    if (!post.seo) post.seo = {};
    if (!post.seo.schemaType) post.seo.schemaType = 'BlogPosting';
    if (!post.seo.canonicalUrl) post.seo.canonicalUrl = `https://mediavault.social/blog/${post.slug}`;
    if (!post.seo.ogImage) post.seo.ogImage = post.coverImage || 'https://mediavault.social/assets/banner.jpg';
    return post;
  }

  loadData() {
    try {
      if (fs.existsSync(POSTS_FILE)) {
        const raw = fs.readFileSync(POSTS_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        this.postsCache = Array.isArray(parsed) ? parsed.map(p => this.normalizePost(p)) : [];
      } else {
        this.postsCache = [];
      }
    } catch (err) {
      console.error('[BlogService] Error loading posts:', err.message);
      this.postsCache = [];
    }

    try {
      if (fs.existsSync(CATEGORIES_FILE)) {
        const raw = fs.readFileSync(CATEGORIES_FILE, 'utf-8');
        this.categoriesCache = JSON.parse(raw);
      } else {
        this.categoriesCache = [];
      }
    } catch (err) {
      console.error('[BlogService] Error loading categories:', err.message);
      this.categoriesCache = [];
    }
  }

  async persistPosts() {
    try {
      await fs.promises.writeFile(POSTS_FILE, JSON.stringify(this.postsCache, null, 2), 'utf-8');
    } catch (err) {
      console.error('[BlogService] Error saving posts to disk:', err.message);
    }
  }

  async persistCategories() {
    try {
      await fs.promises.writeFile(CATEGORIES_FILE, JSON.stringify(this.categoriesCache, null, 2), 'utf-8');
    } catch (err) {
      console.error('[BlogService] Error saving categories to disk:', err.message);
    }
  }

  // ─── Public Queries ──────────────────────────────────────────────────────────

  /**
   * Get posts with search, category, status, and pagination
   */
  getPosts({
    status = 'published',
    category = '',
    tag = '',
    search = '',
    page = 1,
    limit = 9,
    sort = 'newest'
  } = {}) {
    let result = [...this.postsCache];

    // Filter by status (published, draft, or all)
    if (status !== 'all') {
      result = result.filter(p => (p.status || 'published') === status);
    }

    // Filter by category
    if (category) {
      const cleanCat = category.toLowerCase().trim();
      result = result.filter(p => p.category && p.category.toLowerCase() === cleanCat);
    }

    // Filter by tag
    if (tag) {
      const cleanTag = tag.toLowerCase().trim();
      result = result.filter(p => Array.isArray(p.tags) && p.tags.some(t => t.toLowerCase() === cleanTag));
    }

    // Search filter
    if (search) {
      const q = search.toLowerCase().trim();
      result = result.filter(p => {
        const inTitle = (p.title || '').toLowerCase().includes(q);
        const inExcerpt = (p.excerpt || '').toLowerCase().includes(q);
        const inTags = Array.isArray(p.tags) && p.tags.some(t => t.toLowerCase().includes(q));
        return inTitle || inExcerpt || inTags;
      });
    }

    // Sorting
    if (sort === 'popular') {
      result.sort((a, b) => (b.views || 0) - (a.views || 0));
    } else if (sort === 'oldest') {
      result.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    } else {
      // newest
      result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    const total = result.length;
    const currentPage = Math.max(1, parseInt(page) || 1);
    const perPage = Math.max(1, parseInt(limit) || 9);
    const totalPages = Math.ceil(total / perPage) || 1;
    const startIndex = (currentPage - 1) * perPage;
    const paginatedPosts = result.slice(startIndex, startIndex + perPage);

    return {
      posts: paginatedPosts,
      pagination: {
        total,
        page: currentPage,
        perPage,
        totalPages,
        hasMore: currentPage < totalPages
      }
    };
  }

  /**
   * Get post by slug, optionally increment view counter
   */
  async getPostBySlug(slug, incrementView = false) {
    if (!slug) return null;
    const post = this.postsCache.find(p => p.slug === slug);
    if (!post) return null;

    if (incrementView) {
      post.views = (post.views || 0) + 1;
      // Background async persist (non-blocking)
      this.persistPosts().catch(() => {});
    }

    return post;
  }

  /**
   * Get post by ID
   */
  getPostById(id) {
    return this.postsCache.find(p => p.id === id) || null;
  }

  /**
   * Get featured posts
   */
  getFeaturedPosts(limit = 3) {
    return this.postsCache
      .filter(p => (p.status || 'published') === 'published' && p.isFeatured)
      .slice(0, limit);
  }

  /**
   * Get recent posts for widgets and cross-promotion
   */
  getRecentPosts(limit = 5) {
    return this.postsCache
      .filter(p => (p.status || 'published') === 'published')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }

  /**
   * Get related posts
   */
  getRelatedPosts(currentSlug, category, limit = 3) {
    return this.postsCache
      .filter(p => (p.status || 'published') === 'published' && p.slug !== currentSlug && p.category === category)
      .slice(0, limit);
  }

  /**
   * Get categories with post count
   */
  getCategories() {
    const counts = {};
    for (const p of this.postsCache) {
      if ((p.status || 'published') === 'published' && p.category) {
        counts[p.category] = (counts[p.category] || 0) + 1;
      }
    }

    return this.categoriesCache.map(cat => ({
      ...cat,
      postCount: counts[cat.slug] || counts[cat.id] || 0
    }));
  }

  /**
   * Get all unique tags
   */
  getTags() {
    const tagMap = new Map();
    for (const p of this.postsCache) {
      if ((p.status || 'published') === 'published' && Array.isArray(p.tags)) {
        p.tags.forEach(tag => {
          const clean = tag.trim();
          if (clean) tagMap.set(clean, (tagMap.get(clean) || 0) + 1);
        });
      }
    }
    return Array.from(tagMap.entries()).map(([name, count]) => ({ name, count }));
  }

  /**
   * Get category by slug or id
   */
  getCategoryBySlug(slug) {
    if (!slug) return null;
    const clean = slug.toLowerCase().trim();
    return this.categoriesCache.find(c => (c.slug && c.slug.toLowerCase() === clean) || (c.id && c.id.toLowerCase() === clean)) || null;
  }

  /**
   * Create a new category
   */
  async createCategory(data) {
    const name = (data.name || '').trim();
    if (!name) throw new Error('Category name is required');
    const slug = slugify(data.slug || name);
    if (this.categoriesCache.some(c => c.slug === slug || c.id === slug)) {
      throw new Error('A category with this slug already exists');
    }
    const newCat = {
      id: slug,
      name,
      slug,
      description: data.description || '',
      color: data.color || '#0057d9',
      icon: data.icon || '📁'
    };
    this.categoriesCache.push(newCat);
    await this.persistCategories();
    return newCat;
  }

  /**
   * Delete a category (only if no posts are using it)
   */
  async deleteCategory(id) {
    const index = this.categoriesCache.findIndex(c => c.id === id || c.slug === id);
    if (index === -1) return false;
    const cat = this.categoriesCache[index];
    const hasPosts = this.postsCache.some(p => p.category === cat.slug || p.category === cat.id);
    if (hasPosts) {
      throw new Error('Cannot delete category because articles are still assigned to it');
    }
    this.categoriesCache.splice(index, 1);
    await this.persistCategories();
    return true;
  }

  // ─── Admin / CMS Mutations ───────────────────────────────────────────────────

  /**
   * Create a new post
   */
  async createPost(data) {
    const title = (data.title || '').trim();
    if (!title) throw new Error('Post title is required');

    let baseSlug = slugify(data.slug || title);
    let finalSlug = baseSlug;
    let counter = 1;
    while (this.postsCache.some(p => p.slug === finalSlug)) {
      finalSlug = `${baseSlug}-${counter}`;
      counter++;
    }

    const content = data.content || '';
    const readTime = data.readTime || calculateReadTime(content);

    const newPost = {
      id: uuidv4(),
      title,
      slug: finalSlug,
      excerpt: (data.excerpt || '').trim() || title,
      content,
      coverImage: data.coverImage || 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=1200&auto=format&fit=crop&q=80',
      author: data.author || 'MediaVault Team',
      authorRole: data.authorRole || 'Content Specialist',
      authorAvatar: data.authorAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      category: data.category || 'tech-tutorials',
      tags: Array.isArray(data.tags) ? data.tags : (data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : []),
      readTime,
      status: data.status === 'draft' ? 'draft' : 'published',
      isFeatured: Boolean(data.isFeatured),
      views: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      seo: {
        metaTitle: (data.seo && data.seo.metaTitle) || title,
        metaDescription: (data.seo && data.seo.metaDescription) || data.excerpt || title,
        keywords: (data.seo && data.seo.keywords) || '',
        canonicalUrl: (data.seo && data.seo.canonicalUrl) || `https://mediavault.social/blog/${finalSlug}`,
        ogImage: (data.seo && data.seo.ogImage) || data.coverImage || 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=1200&auto=format&fit=crop&q=80',
        schemaType: (data.seo && data.seo.schemaType) || 'BlogPosting',
        focusKeywords: (data.seo && data.seo.focusKeywords) || (data.seo && data.seo.keywords) || '',
      }
    };

    this.postsCache.unshift(newPost);
    await this.persistPosts();
    return newPost;
  }

  /**
   * Update an existing post
   */
  async updatePost(id, updateData) {
    const index = this.postsCache.findIndex(p => p.id === id);
    if (index === -1) throw new Error('Post not found');

    const existing = this.postsCache[index];
    let newSlug = existing.slug;

    if (updateData.slug && updateData.slug !== existing.slug) {
      let baseSlug = slugify(updateData.slug);
      let candidate = baseSlug;
      let counter = 1;
      while (this.postsCache.some(p => p.slug === candidate && p.id !== id)) {
        candidate = `${baseSlug}-${counter}`;
        counter++;
      }
      newSlug = candidate;
    }

    const content = updateData.content !== undefined ? updateData.content : existing.content;
    const readTime = updateData.readTime || calculateReadTime(content);

    const updated = {
      ...existing,
      ...updateData,
      id: existing.id,
      slug: newSlug,
      readTime,
      updatedAt: new Date().toISOString(),
      tags: Array.isArray(updateData.tags) 
        ? updateData.tags 
        : (typeof updateData.tags === 'string' ? updateData.tags.split(',').map(t => t.trim()).filter(Boolean) : existing.tags),
      seo: {
        ...existing.seo,
        ...(updateData.seo || {}),
        canonicalUrl: (updateData.seo && updateData.seo.canonicalUrl) || existing.seo?.canonicalUrl || `https://mediavault.social/blog/${newSlug}`,
        ogImage: (updateData.seo && updateData.seo.ogImage) || updateData.coverImage || existing.seo?.ogImage || existing.coverImage,
        schemaType: (updateData.seo && updateData.seo.schemaType) || existing.seo?.schemaType || 'BlogPosting',
        focusKeywords: (updateData.seo && updateData.seo.focusKeywords) || (updateData.seo && updateData.seo.keywords) || existing.seo?.focusKeywords || existing.seo?.keywords || '',
      }
    };

    this.postsCache[index] = updated;
    await this.persistPosts();
    return updated;
  }

  /**
   * Delete a post
   */
  async deletePost(id) {
    const index = this.postsCache.findIndex(p => p.id === id);
    if (index === -1) return false;

    this.postsCache.splice(index, 1);
    await this.persistPosts();
    return true;
  }

  /**
   * Toggle post published/draft status
   */
  async toggleStatus(id) {
    const post = this.postsCache.find(p => p.id === id);
    if (!post) throw new Error('Post not found');

    post.status = post.status === 'published' ? 'draft' : 'published';
    post.updatedAt = new Date().toISOString();
    await this.persistPosts();
    return post;
  }

  /**
   * Overall Analytics & Stats for Admin CMS Dashboard
   */
  getStats() {
    const totalPosts = this.postsCache.length;
    const publishedPosts = this.postsCache.filter(p => (p.status || 'published') === 'published').length;
    const draftPosts = this.postsCache.filter(p => p.status === 'draft').length;
    const totalViews = this.postsCache.reduce((sum, p) => sum + (p.views || 0), 0);

    const categoryCounts = {};
    for (const p of this.postsCache) {
      if (p.category) {
        categoryCounts[p.category] = (categoryCounts[p.category] || 0) + 1;
      }
    }

    const topPosts = [...this.postsCache]
      .sort((a, b) => (b.views || 0) - (a.views || 0))
      .slice(0, 5)
      .map(p => ({ id: p.id, title: p.title, slug: p.slug, views: p.views || 0, status: p.status }));

    return {
      totalPosts,
      publishedPosts,
      draftPosts,
      totalViews,
      categoryCounts,
      topPosts
    };
  }

  /**
   * Export all data for backup
   */
  exportData() {
    return {
      exportedAt: new Date().toISOString(),
      version: '1.0.0',
      posts: this.postsCache,
      categories: this.categoriesCache
    };
  }

  /**
   * Import data from backup
   */
  async importData(payload) {
    if (!payload || !Array.isArray(payload.posts)) {
      throw new Error('Invalid backup file format. Expected a "posts" array.');
    }

    this.postsCache = payload.posts;
    if (Array.isArray(payload.categories) && payload.categories.length > 0) {
      this.categoriesCache = payload.categories;
      await this.persistCategories();
    }
    await this.persistPosts();
    return { importedPosts: this.postsCache.length };
  }
}

module.exports = new BlogService();
