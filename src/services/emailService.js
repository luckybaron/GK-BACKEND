const transporter = require('../config/mailer');

async function sendOtpEmail({ to, name, otp }) {
  return transporter.sendMail({
    from: `"Garage Kitchen" <${process.env.EMAIL_USER}>`,
    to,
    subject: 'Garage Kitchen — Your Verification Code',
    text: `Hi ${name},\n\nYour 6-digit verification code is: ${otp}\nValid for 10 minutes.\n\n- Garage Kitchen`,
  });
}

async function sendNewEventAlert({ recipients, event }) {
  if (!Array.isArray(recipients) || recipients.length === 0) return;

  return transporter.sendMail({
    from: `"Garage Kitchen" <${process.env.EMAIL_USER}>`,
    bcc: recipients,
    subject: `Garage Kitchen Pop-Up: ${event.title} (${event.event_date})`,
    text: `We are setting up a Garage Kitchen stall!\n\nEvent: ${event.title}\nLocation: ${event.location_name}${event.address ? ` (${event.address})` : ''}\nDate: ${event.event_date}\nTime: ${event.start_time} - ${event.end_time}\n\nSee you there!`,
  });
}

module.exports = {
  sendOtpEmail,
  sendNewEventAlert,
};