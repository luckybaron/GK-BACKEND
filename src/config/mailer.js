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
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  family: 4, // IPv4 force
  auth: { user: emailUser, pass: emailPass },
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 20000,
});

  return transporter;
}

module.exports = { getTransporter };