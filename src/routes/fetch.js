const express = require('express');
const supabase = require('../config/db');

const router = express.Router();

const BASE_EVENTS = [
  {
    id: 'ev-golgappa-001',
    title: 'Gol Gappa Treat',
    start: '2026-12-15T15:00:00-05:00',
    durationMin: 180,
    venue: '2563 Whittaker Dr, Burlington ON L7P 4R1, Canada',
    tag: 'Street Treat',
    summary: '8$ ki plate jisme 8 paani puri (8x8 paani).',
    details:
      '8$ ki plate jisme 8 paani puri — 8x8 paani ke saath.\nEvening treat at 2563 Whittaker Dr, Burlington ON.',
  },
];

function isEventPast(ev, nowMs = Date.now()) {
  const startMs = new Date(ev.start).getTime();
  const durMs = (Number(ev.durationMin) || 0) * 60 * 1000;
  return startMs + durMs < nowMs;
}

function formatEvent(ev, signupsCount, nowMs = Date.now()) {
  const past = isEventPast(ev, nowMs);
  return {
    id: ev.id,
    title: ev.title,
    start: ev.start,
    durationMin: Number(ev.durationMin) || 180,
    venue: ev.venue,
    tag: ev.tag,
    summary: ev.summary,
    details: ev.details,
    signups: Number(signupsCount) || 0,
    isPast: past,
    status: past ? 'past' : 'upcoming',
  };
}

async function fetchEventsFromDb() {
  const { data, error } = await supabase
    .from('events')
    .select('id, title, start_at, duration_min, venue, tag, summary, details')
    .order('start_at', { ascending: true });

  if (error) {
    console.error('Supabase events fetch error:', error);
    return BASE_EVENTS;
  }

  if (!Array.isArray(data) || data.length === 0) {
    return BASE_EVENTS;
  }

  return data.map((row) => ({
    id: row.id,
    title: row.title,
    start: row.start_at,
    durationMin: row.duration_min ?? 180,
    venue: row.venue,
    tag: row.tag || 'Street Treat',
    summary: row.summary || '',
    details: row.details || '',
  }));
}

async function fetchSignupCountsMap(eventIds = []) {
  const countsMap = {};
  for (const id of eventIds) countsMap[id] = 0;

  let query = supabase.from('user_events').select('event_id');
  if (Array.isArray(eventIds) && eventIds.length > 0) {
    query = query.in('event_id', eventIds);
  }

  const { data, error } = await query;
  if (error) {
    console.error('Supabase user_events count error:', error);
    return countsMap;
  }

  for (const row of data || []) {
    if (!row?.event_id) continue;
    countsMap[row.event_id] = (countsMap[row.event_id] || 0) + 1;
  }

  return countsMap;
}

async function getEventsList(nowMs = Date.now()) {
  const baseList = await fetchEventsFromDb();
  const ids = baseList.map((e) => e.id);
  const countsMap = await fetchSignupCountsMap(ids);
  return baseList.map((ev) => formatEvent(ev, countsMap[ev.id] || 0, nowMs));
}

async function getTotalSignupsForEvent(eventId) {
  const targetId = String(eventId || '').trim();
  if (!targetId) return 0;

  const { count, error } = await supabase
    .from('user_events')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', targetId);

  if (error) {
    console.error('Supabase getTotalSignupsForEvent error:', error);
    return 0;
  }

  return Number(count) || 0;
}

async function resolveUserId({ userId, email }) {
  if (userId) return String(userId).trim();
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return null;

  const { data, error } = await supabase
    .from('users')
    .select('user_id')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (error) {
    console.error('Supabase resolveUserId error:', error);
    return null;
  }

  return data?.user_id || null;
}

async function hasUserSignedUp(eventId, emailOrUserId) {
  const targetEventId = String(eventId || '').trim();
  const identifier = String(emailOrUserId || '').trim();
  if (!targetEventId || !identifier) return false;

  const isEmail = identifier.includes('@');
  const resolvedUserId = isEmail
    ? await resolveUserId({ email: identifier.toLowerCase() })
    : identifier;

  if (!resolvedUserId) return false;

  const { data, error } = await supabase
    .from('user_events')
    .select('id')
    .eq('user_id', resolvedUserId)
    .eq('event_id', targetEventId)
    .maybeSingle();

  if (error) {
    console.error('Supabase hasUserSignedUp error:', error);
    return false;
  }

  return Boolean(data);
}

/**
 * Junction entry (public.user_events) mein row insert karta hai.
 * Agar user already is event ke liye registered hai, toh resignup allow nahi karta.
 */
async function recordSignup({ eventId, email, userId = null }) {
  const targetEventId = String(eventId || 'ev-golgappa-001').trim();
  const resolvedUserId = await resolveUserId({ userId, email });

  if (!resolvedUserId) {
    return {
      ok: false,
      alreadySignedUp: false,
      error: 'User record not found for event signup.',
    };
  }

  const alreadyExists = await hasUserSignedUp(targetEventId, resolvedUserId);
  const currentSignups = await getTotalSignupsForEvent(targetEventId);

  if (alreadyExists) {
    return {
      ok: false,
      alreadySignedUp: true,
      eventId: targetEventId,
      userId: resolvedUserId,
      signups: currentSignups,
      error: 'You have already signed up for this event.',
    };
  }

  const { data, error } = await supabase
    .from('user_events')
    .insert({
      user_id: resolvedUserId,
      event_id: targetEventId,
      signed_up_at: new Date().toISOString(),
    })
    .select('id, user_id, event_id, signed_up_at')
    .single();

  if (error) {
    if (error.code === '23505') {
      const latestCount = await getTotalSignupsForEvent(targetEventId);
      return {
        ok: false,
        alreadySignedUp: true,
        eventId: targetEventId,
        userId: resolvedUserId,
        signups: latestCount,
        error: 'You have already signed up for this event.',
      };
    }
    console.error('Supabase recordSignup error:', error);
    return {
      ok: false,
      alreadySignedUp: false,
      error: 'Failed to save event signup.',
    };
  }

  const updatedSignups = await getTotalSignupsForEvent(targetEventId);

  return {
    ok: true,
    alreadySignedUp: false,
    eventId: targetEventId,
    userId: resolvedUserId,
    signups: updatedSignups,
    signupRecord: data,
  };
}

/* ---------- Routes ---------- */

// GET /api/fetch/events — event details + live total signups count from user_events
router.get('/events', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const list = await getEventsList(Date.now());
    return res.json(list);
  } catch (err) {
    console.error('GET /api/fetch/events error:', err);
    return res.status(500).json({ error: 'Failed to fetch events.' });
  }
});

// GET /api/fetch/events/:id/details — single event details + live total signups
router.get('/events/:id/details', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const list = await getEventsList(Date.now());
    const found = list.find((e) => e.id === req.params.id);
    if (!found) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    return res.json(found);
  } catch (err) {
    console.error('GET /api/fetch/events/:id/details error:', err);
    return res.status(500).json({ error: 'Failed to fetch event details.' });
  }
});

// GET /api/fetch/signups/:eventId — event signup count (and optional ?email= duplicate check)
router.get('/signups/:eventId', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const list = await getEventsList(Date.now());
    const found = list.find((e) => e.id === req.params.eventId);
    if (!found) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const email = req.query.email ? String(req.query.email).trim().toLowerCase() : '';
    const alreadySignedUp = email ? await hasUserSignedUp(found.id, email) : false;

    return res.json({
      eventId: found.id,
      title: found.title,
      signups: found.signups,
      isPast: found.isPast,
      alreadySignedUp,
    });
  } catch (err) {
    console.error('GET /api/fetch/signups/:eventId error:', err);
    return res.status(500).json({ error: 'Failed to fetch signup count.' });
  }
});

// POST /api/fetch/signups — junction entry (blocks duplicate signup for same event)
router.post('/signups', async (req, res) => {
  try {
    const { eventId, email, userId } = req.body || {};
    const result = await recordSignup({ eventId, email, userId });

    if (result.alreadySignedUp) {
      return res.status(409).json({
        ok: false,
        alreadySignedUp: true,
        eventId: result.eventId,
        userId: result.userId,
        signups: result.signups,
        error: result.error,
      });
    }

    if (!result.ok) {
      return res.status(400).json({
        ok: false,
        error: result.error || 'Unable to register signup.',
      });
    }

    return res.status(201).json({
      ok: true,
      alreadySignedUp: false,
      eventId: result.eventId,
      userId: result.userId,
      signups: result.signups,
      signup: result.signupRecord,
    });
  } catch (err) {
    console.error('POST /api/fetch/signups error:', err);
    return res.status(500).json({ error: 'Failed to record event signup.' });
  }
});

router.recordSignup = recordSignup;
router.hasUserSignedUp = hasUserSignedUp;
router.getTotalSignupsForEvent = getTotalSignupsForEvent;
module.exports = router;