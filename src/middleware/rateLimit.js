const rateLimit = require('express-rate-limit');

const WINDOW_MS = 15 * 60 * 1000;
const isProduction = process.env.NODE_ENV === 'production';
const isBypassEnabled = !isProduction && process.env.DISABLE_RATE_LIMIT === 'true';

const passThrough = (req, res, next) => next();

function normalizeIp(req) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(ip).replace(/^::ffff:/, '');
}

function getEmailPart(req) {
  const rawEmail = req.body?.email;
  if (typeof rawEmail !== 'string') return '';
  return rawEmail.trim().toLowerCase().slice(0, 120);
}

const createLimiter = ({ max, message, keyFn }) => {
  if (isBypassEnabled) {
    return passThrough;
  }

  return rateLimit({
    windowMs: WINDOW_MS,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator:
      keyFn ||
      ((req) => `${normalizeIp(req)}:${req.baseUrl || ''}${req.path || ''}`),
    handler: (req, res) => {
      const resetTime = req.rateLimit?.resetTime instanceof Date
        ? req.rateLimit.resetTime.getTime()
        : Date.now() + WINDOW_MS;
      const retryAfterSec = Math.max(1, Math.ceil((resetTime - Date.now()) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: message,
        retryAfterSec,
      });
    },
  });
};

const globalLimiter = createLimiter({
  max: 120,
  message: 'Too many requests. Please slow down.',
  keyFn: (req) => normalizeIp(req),
});

const otpSendLimiter = createLimiter({
  max: 5,
  message: 'Too many OTP requests. Try again in 15 minutes.',
  keyFn: (req) => {
    const ip = normalizeIp(req);
    const email = getEmailPart(req);
    return email ? `otp-send:${ip}:${email}` : `otp-send:${ip}`;
  },
});

const otpVerifyLimiter = createLimiter({
  max: 15,
  message: 'Too many verification attempts. Try again later.',
  keyFn: (req) => {
    const ip = normalizeIp(req);
    const email = getEmailPart(req);
    return email ? `otp-verify:${ip}:${email}` : `otp-verify:${ip}`;
  },
});

module.exports = {
  globalLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
};