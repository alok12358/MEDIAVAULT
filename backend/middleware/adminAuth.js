const jwt = require('jsonwebtoken');
const config = require('../config');

/**
 * Middleware to authenticate Admin requests for CMS
 */
function authenticateAdmin(req, res, next) {
  if (!config.ADMIN_ENABLED) return res.status(503).json({ error: 'Admin access is not configured' });
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Admin authorization token required' });
  }

  const token = authHeader.substring(7);

  try {
    const decoded = jwt.verify(token, config.ADMIN_JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || decoded.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: Admin privileges required' });
    }
    req.admin = decoded;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Admin session expired. Please log in again.' });
    }
    return res.status(401).json({ error: 'Invalid admin token' });
  }
}

module.exports = { authenticateAdmin };
