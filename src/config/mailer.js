const nodemailer = require('nodemailer');

let transporter = null;

// Transporter sirf tab banta hai jab SMTP actually chahiye (localhost).
// Render pe Resend use hoga to ye kabhi call hi nahi hoga, isliye crash nahi hoga.
function getTransporter() {
  if (transporter) return transporter;

  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;

  if (!emailUser || !emailPass) {
    throw new Error(
      'Missing EMAIL_USER or EMAIL_PASS in environment variables (needed for Gmail SMTP). ' +
        'Ya to inhe set karo, ya RESEND_API_KEY set karo.'
    );
  }

  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: emailUser, pass: emailPass },
    // Fail fast, hang nahi hoga agar port blocked hai
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  return transporter;
}

module.exports = { getTransporter };