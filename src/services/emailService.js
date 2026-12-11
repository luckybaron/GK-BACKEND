const RESEND_API_URL = 'https://api.resend.com/emails';
const transporter = require('../config/mailer');

function getDefaultFrom() {
  return process.env.EMAIL_FROM || `Garage Kitchen <${process.env.EMAIL_USER}>`;
}

async function sendViaResend({ from, to, bcc, subject, text }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('Missing RESEND_API_KEY in environment variables.');
  }

  const res = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      ...(Array.isArray(bcc) && bcc.length > 0 ? { bcc } : {}),
      subject,
      text,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Resend API error (${res.status}): ${errBody}`);
  }

  return res.json();
}

async function deliverMail({ to, bcc, subject, text }) {
  const from = getDefaultFrom();

  // Render / cloud pe RESEND_API_KEY set hoga toh HTTPS (443) se bhejega
  if (process.env.RESEND_API_KEY) {
    return sendViaResend({ from, to, bcc, subject, text });
  }

  // Localhost pe RESEND_API_KEY nahi hoga toh Gmail SMTP transporter use karega
  return transporter.sendMail({
    from,
    to,
    ...(Array.isArray(bcc) && bcc.length > 0 ? { bcc } : {}),
    subject,
    text,
  });
}

async function sendOtpEmail({ to, name, otp }) {
  return deliverMail({
    to,
    subject: 'Garage Kitchen — Your Verification Code',
    text: `Hi ${name},\n\nYour 6-digit verification code is: ${otp}\nValid for 10 minutes.\n\n- Garage Kitchen`,
  });
}

async function sendNewEventAlert({ recipients, event }) {
  if (!Array.isArray(recipients) || recipients.length === 0) return;

  return deliverMail({
    to: process.env.EMAIL_USER || recipients[0],
    bcc: recipients,
    subject: `Garage Kitchen Pop-Up: ${event.title} (${event.event_date})`,
    text: `We are setting up a Garage Kitchen stall!\n\nEvent: ${event.title}\nLocation: ${event.location_name}${event.address ? ` (${event.address})` : ''}\nDate: ${event.event_date}\nTime: ${event.start_time} - ${event.end_time}\n\nSee you there!`,
  });
}

module.exports = {
  sendOtpEmail,
  sendNewEventAlert,
};