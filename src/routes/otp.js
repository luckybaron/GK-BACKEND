const express = require('express');
const supabase = require('../config/db');
const { isValidEmail, generateOTP, hashOTP, safeEqual } = require('../utils/security');
const { otpSendLimiter, otpVerifyLimiter } = require('../middleware/rateLimit');
const { sendOtpEmail } = require('../services/emailService');

const router = express.Router();

const OTP_EXPIRY_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

function isValidOtpMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  try {
    return Boolean(safeEqual(a, b));
  } catch {
    return false;
  }
}

async function hasUserSignedUpForEvent(userId, eventId) {
  if (!userId || typeof eventId !== 'string' || !eventId.trim()) {
    return false;
  }
  const { data, error } = await supabase
    .from('user_events')
    .select('user_id')
    .eq('user_id', userId)
    .eq('event_id', eventId.trim())
    .maybeSingle();

  if (error) {
    console.error('Supabase user_events lookup error:', error);
    return false;
  }
  return Boolean(data);
}

async function getEventSignupCount(eventId) {
  if (typeof eventId !== 'string' || !eventId.trim()) return undefined;
  const { count, error } = await supabase
    .from('user_events')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', eventId.trim());

  if (error) return undefined;
  return Number(count) || 0;
}

async function issueAndSendOtp({ userId, email, name }) {
  const { data: latestOtp, error: latestErr } = await supabase
    .from('otp_verifications')
    .select('created_at')
    .eq('user_id', userId)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestErr) {
    console.error('Supabase latest otp check error:', latestErr);
  }

  if (latestOtp?.created_at) {
    const elapsedMs = Date.now() - new Date(latestOtp.created_at).getTime();
    if (elapsedMs < RESEND_COOLDOWN_MS) {
      const retryAfterSec = Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000);
      return {
        cooldown: true,
        retryAfterSec,
      };
    }
  }

  const otp = generateOTP();
  const otpHash = hashOTP(otp, userId);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS).toISOString();

  const { error: delOtpErr } = await supabase
    .from('otp_verifications')
    .delete()
    .eq('user_id', userId)
    .is('verified_at', null);

  if (delOtpErr) {
    console.error('Supabase otp_verifications delete error:', delOtpErr);
  }

  const { error: otpErr } = await supabase.from('otp_verifications').insert({
    user_id: userId,
    otp_hash: otpHash,
    expires_at: expiresAt,
  });

  if (otpErr) {
    console.error('Supabase otp_verifications insert error:', otpErr);
    throw new Error('OTP_CREATE_FAILED');
  }

  try {
    await sendOtpEmail({ to: email, name, otp });
    return { cooldown: false };
  } catch (err) {
    console.error('Mail error:', err?.message || err);
    throw new Error('MAIL_SEND_FAILED');
  }
}

router.post('/send', otpSendLimiter, async (req, res) => {
  const { name, email, browserLocation, metadata } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
    return res.status(400).json({ error: 'Enter a valid name (2-80 characters).' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const nowIso = new Date().toISOString();
  const safeMetadata =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
  const targetEventId =
    typeof safeMetadata.eventId === 'string' && safeMetadata.eventId.trim()
      ? safeMetadata.eventId.trim()
      : '';

  const { data: existingUser } = await supabase
    .from('users')
    .select('user_id')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (existingUser?.user_id && targetEventId) {
    const alreadyInEvent = await hasUserSignedUpForEvent(existingUser.user_id, targetEventId);
    if (alreadyInEvent) {
      const signups = await getEventSignupCount(targetEventId);
      return res.status(409).json({
        error: 'You have already signed up for this event.',
        alreadySignedUp: true,
        ...(Number.isFinite(signups) ? { signups } : {}),
      });
    }
  }

  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .upsert(
      { email: normalizedEmail, name: cleanName, last_online: nowIso },
      { onConflict: 'email' }
    )
    .select('user_id')
    .single();

  if (userErr || !userRow) {
    console.error('Supabase users upsert error:', userErr);
    return res.status(500).json({ error: 'Could not initialize user record.' });
  }

  const userId = userRow.user_id;

  const { error: infoErr } = await supabase.from('user_info').upsert(
    {
      user_id: userId,
      browser_location: typeof browserLocation === 'string' ? browserLocation.slice(0, 200) : null,
      user_agent: (req.headers['user-agent'] || '').slice(0, 300),
      metadata: safeMetadata,
      updated_at: nowIso,
    },
    { onConflict: 'user_id' }
  );

  if (infoErr) {
    console.error('Supabase user_info upsert error:', infoErr);
  }

  try {
    const result = await issueAndSendOtp({
      userId,
      email: normalizedEmail,
      name: cleanName,
    });

    if (result.cooldown) {
      return res.status(429).json({
        error: `Please wait ${result.retryAfterSec}s before requesting another OTP.`,
        retryAfterSec: result.retryAfterSec,
      });
    }

    return res.json({ message: 'OTP sent to your email.' });
  } catch (err) {
    if (err.message === 'MAIL_SEND_FAILED') {
      return res.status(500).json({ error: 'Failed to send verification email.' });
    }
    return res.status(500).json({ error: 'Failed to create OTP.' });
  }
});

router.post('/resend', otpSendLimiter, async (req, res) => {
  const { email } = req.body || {};

  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const nowIso = new Date().toISOString();

  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('user_id, name')
    .eq('email', normalizedEmail)
    .single();

  if (userErr || !userRow) {
    return res.status(400).json({ error: 'No signup request found for this email.' });
  }

  const { error: updErr } = await supabase
    .from('users')
    .update({ last_online: nowIso })
    .eq('user_id', userRow.user_id);

  if (updErr) {
    console.error('Supabase resend user update error:', updErr);
  }

  try {
    const result = await issueAndSendOtp({
      userId: userRow.user_id,
      email: normalizedEmail,
      name: userRow.name || 'Guest',
    });

    if (result.cooldown) {
      return res.status(429).json({
        error: `Please wait ${result.retryAfterSec}s before resending OTP.`,
        retryAfterSec: result.retryAfterSec,
      });
    }

    return res.json({ message: 'A new OTP has been sent to your email.' });
  } catch (err) {
    if (err.message === 'MAIL_SEND_FAILED') {
      return res.status(500).json({ error: 'Failed to resend verification email.' });
    }
    return res.status(500).json({ error: 'Failed to create new OTP.' });
  }
});

router.post('/verify', otpVerifyLimiter, async (req, res) => {
  const { email, otp, allowNotifications = true, eventId } = req.body || {};

  if (!isValidEmail(email) || typeof otp !== 'string' || !/^\d{6}$/.test(otp.trim())) {
    return res.status(400).json({ error: 'Valid email and 6-digit OTP are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const cleanEventId = typeof eventId === 'string' ? eventId.trim() : '';

  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('user_id')
    .eq('email', normalizedEmail)
    .single();

  if (userErr || !userRow) {
    console.error('Supabase verify user lookup error:', userErr);
    return res.status(400).json({ error: 'No signup request found for this email.' });
  }

  const userId = userRow.user_id;

  if (cleanEventId) {
    const alreadyInEvent = await hasUserSignedUpForEvent(userId, cleanEventId);
    if (alreadyInEvent) {
      const signups = await getEventSignupCount(cleanEventId);
      return res.status(409).json({
        error: 'You have already signed up for this event.',
        alreadySignedUp: true,
        ...(Number.isFinite(signups) ? { signups } : {}),
      });
    }
  }

  const { data: latestOtp, error: otpErr } = await supabase
    .from('otp_verifications')
    .select('otp_id, otp_hash, attempts, expires_at')
    .eq('user_id', userId)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (otpErr || !latestOtp) {
    console.error('Supabase verify otp lookup error:', otpErr);
    return res.status(400).json({ error: 'No active OTP found. Request a new code.' });
  }

  if (new Date(latestOtp.expires_at) < new Date()) {
    return res.status(400).json({ error: 'OTP expired. Request a new code.' });
  }

  const currentAttempts = Number(latestOtp.attempts || 0);
  if (currentAttempts >= 5) {
    return res.status(429).json({ error: 'Too many wrong OTP tries. Request a new code.' });
  }

  const submittedHash = hashOTP(otp.trim(), userId);
  if (!isValidOtpMatch(submittedHash, latestOtp.otp_hash)) {
    const nextAttempts = currentAttempts + 1;
    const { error: attErr } = await supabase
      .from('otp_verifications')
      .update({ attempts: nextAttempts })
      .eq('otp_id', latestOtp.otp_id);

    if (attErr) {
      console.error('Supabase otp attempts update error:', attErr);
    }

    return res.status(400).json({ error: 'Invalid OTP code.' });
  }

  const nowIso = new Date().toISOString();

  const { error: verOtpErr } = await supabase
    .from('otp_verifications')
    .update({ verified_at: nowIso })
    .eq('otp_id', latestOtp.otp_id);

  if (verOtpErr) {
    console.error('Supabase otp verified_at update error:', verOtpErr);
    return res.status(500).json({ error: 'Failed to mark OTP verified.' });
  }

  const { error: updUserErr } = await supabase
    .from('users')
    .update({ is_verified: true, last_online: nowIso })
    .eq('user_id', userId);

  if (updUserErr) {
    console.error('Supabase users verify update error:', updUserErr);
    return res.status(500).json({ error: 'Failed to update user status.' });
  }

  const { error: subErr } = await supabase
    .from('subscribers')
    .upsert({ user_id: userId, unsubscribed_at: null }, { onConflict: 'user_id' });

  if (subErr) {
    console.error('Supabase subscribers upsert error:', subErr);
  }

  const notifAllowed = Boolean(allowNotifications);
  const { error: prefErr } = await supabase.from('notification_preferences').upsert(
    {
      user_id: userId,
      allow_notifications: notifAllowed,
      updated_at: nowIso,
    },
    { onConflict: 'user_id' }
  );

  if (prefErr) {
    console.error('Supabase notification_preferences upsert error:', prefErr);
  }

  let isNewSignup = false;
  if (cleanEventId) {
    const { data: insertedRows, error: ueErr } = await supabase
      .from('user_events')
      .upsert(
        { user_id: userId, event_id: cleanEventId },
        { onConflict: 'user_id,event_id', ignoreDuplicates: true }
      )
      .select('user_id');

    if (ueErr) {
      console.error('Supabase user_events upsert error:', ueErr);
      return res.status(500).json({ error: 'Failed to save event signup.' });
    }

    isNewSignup = Array.isArray(insertedRows) && insertedRows.length > 0;
    if (!isNewSignup) {
      const signups = await getEventSignupCount(cleanEventId);
      return res.status(409).json({
        error: 'You have already signed up for this event.',
        alreadySignedUp: true,
        ...(Number.isFinite(signups) ? { signups } : {}),
      });
    }
  }

  const signups = cleanEventId ? await getEventSignupCount(cleanEventId) : undefined;

  return res.json({
    message: 'Verified and registered for Garage Kitchen updates!',
    userId,
    allowNotifications: notifAllowed,
    ...(Number.isFinite(signups) ? { signups } : {}),
  });
});

module.exports = router;