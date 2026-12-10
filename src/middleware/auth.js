const { safeEqual } = require('../utils/security');

function requireAdminSecret(req, res, next) {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) {
    console.error('Missing ADMIN_SECRET in environment variables.');
    return res.status(500).json({ error: 'Server auth configuration error.' });
  }

  const adminHeader = req.headers['x-admin-secret'];
  if (!safeEqual(adminHeader, adminSecret)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  return next();
}

module.exports = { requireAdminSecret };