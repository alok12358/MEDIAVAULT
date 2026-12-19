const express = require('express');
const router = express.Router();
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const { authBruteForceLimiter } = require('../middleware/rateLimit');

// In-memory user store (replace with DB in production)
// For production, use MongoDB Atlas or PostgreSQL
const users = new Map();

// In-memory download history store
const downloadHistory = new Map(); // userId -> [{...}]
const savedProfiles = new Map();   // userId -> [{username, ...}]

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/auth/register
 * Register a new user with brute-force rate limit protection
 */
router.post('/register', authBruteForceLimiter, async (req, res) => {
  const { username, email, password } = req.body;

  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanUsername = String(username).trim().toLowerCase();

  if (!EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 100) {
    return res.status(400).json({ error: 'Please provide a valid email address' });
  }

  if (password.length < 6 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be between 6 and 128 characters' });
  }

  if (!/^[a-zA-Z0-9._]{3,20}$/.test(cleanUsername)) {
    return res.status(400).json({ error: 'Username must be 3-20 characters, alphanumeric, dots or underscores only' });
  }

  // Check if user already exists
  for (const [, user] of users) {
    if (user.email === cleanEmail) {
      return res.status(409).json({ error: 'Email already registered' });
    }
    if (user.username === cleanUsername) {
      return res.status(409).json({ error: 'Username already taken' });
    }
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  const userId = uuidv4();

  const user = {
    id: userId,
    username: cleanUsername,
    email: cleanEmail,
    password: hashedPassword,
    createdAt: new Date().toISOString(),
    downloadCount: 0,
  };

  users.set(userId, user);
  downloadHistory.set(userId, []);
  savedProfiles.set(userId, []);

  const token = jwt.sign(
    { id: userId, username: user.username, email: user.email },
    config.JWT_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN }
  );

  res.status(201).json({
    success: true,
    token,
    user: { id: userId, username: user.username, email: user.email }
  });
});

/**
 * POST /api/auth/login
 * Login existing user with brute-force rate limit protection
 */
router.post('/login', authBruteForceLimiter, async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const cleanEmail = String(email).trim().toLowerCase();

  if (!EMAIL_REGEX.test(cleanEmail) || password.length > 128) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  let foundUser = null;
  for (const [, user] of users) {
    if (user.email === cleanEmail) {
      foundUser = user;
      break;
    }
  }

  if (!foundUser) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const isValidPassword = await bcrypt.compare(password, foundUser.password);
  if (!isValidPassword) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = jwt.sign(
    { id: foundUser.id, username: foundUser.username, email: foundUser.email },
    config.JWT_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN }
  );

  res.json({
    success: true,
    token,
    user: { id: foundUser.id, username: foundUser.username, email: foundUser.email }
  });
});

/**
 * GET /api/auth/me
 * Get current user info
 */
router.get('/me', require('../middleware/auth').authenticate, (req, res) => {
  const user = users.get(req.user.id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  res.json({
    success: true,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      createdAt: user.createdAt,
      downloadCount: user.downloadCount,
    }
  });
});

/**
 * POST /api/auth/history
 * Save a download to user history
 */
router.post('/history', require('../middleware/auth').authenticate, (req, res) => {
  const { type, username, mediaUrl, thumbnailUrl, filename } = req.body;
  const userId = req.user.id;

  const history = downloadHistory.get(userId) || [];
  const entry = {
    id: uuidv4(),
    type,
    username,
    mediaUrl,
    thumbnailUrl,
    filename,
    downloadedAt: new Date().toISOString(),
  };

  history.unshift(entry);
  // Keep only last 100
  downloadHistory.set(userId, history.slice(0, 100));

  // Increment download count
  const user = users.get(userId);
  if (user) {
    user.downloadCount = (user.downloadCount || 0) + 1;
    users.set(userId, user);
  }

  res.json({ success: true, entry });
});

/**
 * GET /api/auth/history
 * Get user download history
 */
router.get('/history', require('../middleware/auth').authenticate, (req, res) => {
  const history = downloadHistory.get(req.user.id) || [];
  res.json({ success: true, history });
});

/**
 * POST /api/auth/saved
 * Save a profile to favorites
 */
router.post('/saved', require('../middleware/auth').authenticate, (req, res) => {
  const { username, profilePicUrl, fullName, followersCount } = req.body;
  const userId = req.user.id;

  const saved = savedProfiles.get(userId) || [];
  const exists = saved.find(p => p.username === username);
  if (exists) {
    return res.status(409).json({ error: 'Profile already saved' });
  }

  saved.push({ username, profilePicUrl, fullName, followersCount, savedAt: new Date().toISOString() });
  savedProfiles.set(userId, saved);
  res.json({ success: true });
});

/**
 * GET /api/auth/saved
 * Get saved profiles
 */
router.get('/saved', require('../middleware/auth').authenticate, (req, res) => {
  const saved = savedProfiles.get(req.user.id) || [];
  res.json({ success: true, saved });
});

/**
 * DELETE /api/auth/saved/:username
 * Remove a saved profile
 */
router.delete('/saved/:username', require('../middleware/auth').authenticate, (req, res) => {
  const userId = req.user.id;
  const { username } = req.params;
  let saved = savedProfiles.get(userId) || [];
  saved = saved.filter(p => p.username !== username);
  savedProfiles.set(userId, saved);
  res.json({ success: true });
});

// ─── Chrome CDP & Instagram Session Helpers ──────────────────────────────────
const cdpScraper = require('../services/cdpScraper');
const { authenticateAdmin } = require('../middleware/adminAuth');
const fs = require('fs');

router.get('/instagram-session-status', authenticateAdmin, async (req, res) => {
  const cdpAvailable = await cdpScraper.isCdpAvailable();
  const cookiesPath = path.join(__dirname, '..', 'cookies.txt');
  const hasSessionInTxt = fs.existsSync(cookiesPath) && fs.readFileSync(cookiesPath, 'utf-8').includes('sessionid');
  res.json({
    success: true,
    cdpAvailable,
    hasSessionInCookiesTxt: hasSessionInTxt,
  });
});

router.post('/open-instagram-login', authenticateAdmin, async (req, res) => {
  const result = await cdpScraper.openInstagramLoginTab();
  res.json(result);
});

router.post('/sync-chrome-cookies', authenticateAdmin, async (req, res) => {
  const result = await cdpScraper.syncCdpCookiesToTxt();
  res.json({ success: result });
});

module.exports = router;
