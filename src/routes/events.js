const express = require('express');
const supabase = require('../config/db');
const { requireAdminSecret } = require('../middleware/auth');
const { sendNewEventAlert } = require('../services/emailService');

const router = express.Router();

router.get('/', async (req, res) => {
  const { data, error } = await supabase
    .from('events')
    .select('event_id, title, location_name, address, event_date, start_time, end_time, status')
    .eq('status', 'upcoming')
    .order('event_date', { ascending: true })
    .order('start_time', { ascending: true });

  if (error) {
    return res.status(500).json({ error: 'Failed to load events.' });
  }
  return res.json(data);
});

router.post('/', requireAdminSecret, async (req, res) => {
  const { title, location_name, address, event_date, start_time, end_time } = req.body || {};
  if (!title || !location_name || !event_date || !start_time || !end_time) {
    return res.status(400).json({ error: 'Missing required event fields.' });
  }

  const { data: createdEvent, error: eventErr } = await supabase
    .from('events')
    .insert({
      title: String(title).trim(),
      location_name: String(location_name).trim(),
      address: address ? String(address).trim() : null,
      event_date,
      start_time,
      end_time,
      status: 'upcoming',
    })
    .select()
    .single();

  if (eventErr) {
    return res.status(500).json({ error: 'Failed to create event.' });
  }

  const { data: optedInUsers } = await supabase
    .from('notification_preferences')
    .select('user_id, users!inner(email, is_verified)')
    .eq('allow_notifications', true)
    .eq('users.is_verified', true);

  const recipients = (optedInUsers || [])
    .map((row) => row.users?.email)
    .filter(Boolean);

  if (recipients.length > 0) {
    try {
      await sendNewEventAlert({ recipients, event: createdEvent });
    } catch (mailErr) {
      console.error('Notification email error:', mailErr.message);
    }
  }

  return res.status(201).json({
    message: 'Event created.',
    event: createdEvent,
    notifiedCount: recipients.length,
  });
});

module.exports = router;