const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

const NEWSLETTER_FILE = path.join(__dirname, '..', 'data', 'newsletter.json');

/**
 * Load subscribers from JSON file
 */
function loadSubscribers() {
  try {
    if (fs.existsSync(NEWSLETTER_FILE)) {
      return JSON.parse(fs.readFileSync(NEWSLETTER_FILE, 'utf-8'));
    }
  } catch (_) {}
  return [];
}

/**
 * Save subscribers to JSON file
 */
async function saveSubscribers(subs) {
  await fs.promises.writeFile(NEWSLETTER_FILE, JSON.stringify(subs, null, 2), 'utf-8');
}

/**
 * Basic email validation
 */
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

/**
 * POST /api/newsletter/subscribe
 * Subscribe an email to the newsletter
 */
router.post('/subscribe', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'A valid email address is required.' });
    }

    const subscribers = loadSubscribers();

    // Duplicate check
    if (subscribers.some(s => s.email === email)) {
      return res.json({ success: true, message: 'You are already subscribed! Thanks for being part of MediaVault.' });
    }

    // Add new subscriber
    subscribers.push({
      email,
      subscribedAt: new Date().toISOString(),
      source: req.body.source || 'blog',
    });

    await saveSubscribers(subscribers);

    console.log(`[Newsletter] New subscriber: ${email} (total: ${subscribers.length})`);

    res.json({
      success: true,
      message: 'You are subscribed! Expect expert guides and updates from MediaVault.',
      total: subscribers.length
    });
  } catch (err) {
    console.error('[Newsletter] Subscribe error:', err.message);
    res.status(500).json({ success: false, error: 'Subscription failed. Please try again.' });
  }
});

/**
 * GET /api/newsletter/status
 * Public check: returns subscriber count (no emails disclosed)
 */
router.get('/status', (req, res) => {
  try {
    const count = loadSubscribers().length;
    res.json({ success: true, subscriberCount: count });
  } catch (_) {
    res.json({ success: true, subscriberCount: 0 });
  }
});

module.exports = router;
