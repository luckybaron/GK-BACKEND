const express = require('express');
const supabase = require('../config/db');
const { isValidEmail } = require('../utils/security');
const { otpSendLimiter } = require('../middleware/rateLimit');

const router = express.Router();

async function hasUserSignedUpForEvent(userId, eventId) {
  if (!userId || typeof eventId !== 'string' || !eventId.trim()) return false;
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

function alreadySignedUpResponse(res, signups) {
  return res.status(409).json({
    error: 'You have already signed up for this event.',
    alreadySignedUp: true,
    ...(Number.isFinite(signups) ? { signups } : {}),
  });
}

/* Direct signup, no OTP */
router.post('/signup', otpSendLimiter, async (req, res) => {
  const { name, email, allowNotifications = true, eventId, browserLocation, metadata } =
    req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
    return res.status(400).json({ error: 'Enter a valid name (2-80 characters).' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  const cleanEventId = typeof eventId === 'string' ? eventId.trim() : '';
  if (!cleanEventId) {
    return res.status(400).json({ error: 'Event is required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const nowIso = new Date().toISOString();
  const safeMetadata =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};

  // 1. Already signed up?
  const { data: existingUser } = await supabase
    .from('users')
    .select('user_id')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (existingUser?.user_id) {
    const already = await hasUserSignedUpForEvent(existingUser.user_id, cleanEventId);
    if (already) {
      return alreadySignedUpResponse(res, await getEventSignupCount(cleanEventId));
    }
  }

  // 2. Create / update user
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
    return res.status(500).json({ error: 'Could not create user record.' });
  }

  const userId = userRow.user_id;

  // 3. Extra info (non-fatal)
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
  if (infoErr) console.error('Supabase user_info upsert error:', infoErr);

  // 4. Subscriber + notification preference (non-fatal)
  const notifAllowed = Boolean(allowNotifications);

  const { error: subErr } = await supabase
    .from('subscribers')
    .upsert({ user_id: userId, unsubscribed_at: null }, { onConflict: 'user_id' });
  if (subErr) console.error('Supabase subscribers upsert error:', subErr);

  const { error: prefErr } = await supabase.from('notification_preferences').upsert(
    { user_id: userId, allow_notifications: notifAllowed, updated_at: nowIso },
    { onConflict: 'user_id' }
  );
  if (prefErr) console.error('Supabase notification_preferences upsert error:', prefErr);

  // 5. Register for the event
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

  const isNewSignup = Array.isArray(insertedRows) && insertedRows.length > 0;
  const signups = await getEventSignupCount(cleanEventId);

  if (!isNewSignup) {
    return alreadySignedUpResponse(res, signups);
  }

  return res.json({
    message: "You're signed up for Garage Kitchen!",
    userId,
    allowNotifications: notifAllowed,
    ...(Number.isFinite(signups) ? { signups } : {}),
  });
});

module.exports = router;