-- =========================================================
-- GARAGE KITCHEN — COMPLETE DATABASE SCHEMA (PostgreSQL / Supabase)
-- =========================================================

-- 1. Users table
CREATE TABLE IF NOT EXISTS public.users (
  user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  last_online TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON public.users (LOWER(email));

-- 2. User extra info & metadata
CREATE TABLE IF NOT EXISTS public.user_info (
  user_id UUID PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  browser_location TEXT,
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. OTP verifications table
CREATE TABLE IF NOT EXISTS public.otp_verifications (
  otp_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_verifications_user_active
  ON public.otp_verifications (user_id, created_at DESC)
  WHERE verified_at IS NULL;

-- 4. Subscribers table
CREATE TABLE IF NOT EXISTS public.subscribers (
  user_id UUID PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unsubscribed_at TIMESTAMPTZ
);

-- 5. Notification preferences table
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  allow_notifications BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Events table (event details ek jagah stored)
CREATE TABLE IF NOT EXISTS public.events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  start_at TIMESTAMPTZ NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 180,
  venue TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT 'Event',
  summary TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Junction table: user_events (links user_id <-> event_id; prevents duplicate signup per event)
CREATE TABLE IF NOT EXISTS public.user_events (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  signed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_event UNIQUE (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_user_events_event_id ON public.user_events (event_id);
CREATE INDEX IF NOT EXISTS idx_user_events_user_id ON public.user_events (user_id);

-- =========================================================
-- SEED DATA: Gol Gappa Treat
-- =========================================================
INSERT INTO public.events (id, title, start_at, duration_min, venue, tag, summary, details)
VALUES (
  'ev-golgappa-001',
  'Gol Gappa Treat',
  '2026-12-15T15:00:00-05:00',
  180,
  '2563 Whittaker Dr, Burlington ON L7P 4R1, Canada',
  'Street Treat',
  '8$ ki plate jisme 8 paani puri (8x8 paani).',
  '8$ ki plate jisme 8 paani puri — 8x8 paani ke saath.' || E'\n' || 'Evening treat at 2563 Whittaker Dr, Burlington ON.'
)
ON CONFLICT (id) DO NOTHING;

-- =========================================================
-- USEFUL QUERIES FOR FETCH & DUPLICATE CHECK
-- =========================================================

-- A. Fetch all events with live total signups count from junction table:
-- SELECT
--   e.id,
--   e.title,
--   e.start_at AS start,
--   e.duration_min AS "durationMin",
--   e.venue,
--   e.tag,
--   e.summary,
--   e.details,
--   COUNT(ue.id)::int AS signups
-- FROM public.events e
-- LEFT JOIN public.user_events ue ON ue.event_id = e.id
-- GROUP BY e.id, e.title, e.start_at, e.duration_min, e.venue, e.tag, e.summary, e.details
-- ORDER BY e.start_at ASC;

-- B. Fetch total signups for one event:
-- SELECT event_id, COUNT(*)::int AS signups
-- FROM public.user_events
-- WHERE event_id = 'ev-golgappa-001'
-- GROUP BY event_id;

-- C. Check if user already signed up for event (do not allow resignup):
-- SELECT EXISTS (
--   SELECT 1 FROM public.user_events
--   WHERE user_id = $1 AND event_id = $2
-- ) AS already_signed_up;