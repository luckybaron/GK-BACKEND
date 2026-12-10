const crypto = require('crypto');

const isValidEmail = (email) =>
  typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

const generateOTP = () => crypto.randomInt(100000, 1000000).toString();

const hashOTP = (otp, userId) =>
  crypto
    .createHmac('sha256', process.env.OTP_SECRET || 'dev_secret')
    .update(`${userId}:${otp}`)
    .digest('hex');

const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

module.exports = {
  isValidEmail,
  generateOTP,
  hashOTP,
  safeEqual,
};