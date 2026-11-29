-- 180: open_house_alerts — "Email me {city} open houses every Thursday", with an email address only.
--
-- WHY. "open houses {city}" is searched ~18x "toronto housing market" in Ontario (see 177). The
-- /open-houses/{city} page answers the week a reader looks; this brings the reader back every
-- week: on Thursday the nightly alerts worker (scripts/worker/alerts.ts, runOpenHouseAlertsPhase)
-- emails the public open houses from Thursday to Sunday in the city. No account, like
-- price_alerts (179), and the same one-click unsubscribe (/api/listing-alerts/unsubscribe).
--
-- One alert per (email, city_slug). Written by /api/open-house-alerts with the service role.
-- No browser access. last_sent_on (a Toronto date) makes the Thursday send idempotent when the
-- worker runs twice in a night.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.open_house_alerts (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        text        NOT NULL,              -- stored lowercased by the API
  city_slug    text        NOT NULL,              -- the /open-houses/{slug} city, e.g. "mississauga"
  city         text        NOT NULL,              -- display name, e.g. "Mississauga"
  source       text,                              -- where it was made, e.g. "open_houses"
  status       text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unsubscribed')),
  last_sent_on date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS open_house_alerts_email_city ON public.open_house_alerts (email, city_slug);
CREATE INDEX IF NOT EXISTS open_house_alerts_active ON public.open_house_alerts (status) WHERE status = 'active';

ALTER TABLE public.open_house_alerts ENABLE ROW LEVEL SECURITY;
-- No policies: anon and authenticated get nothing; the service role bypasses RLS.

-- ── Data API grants (REQUIRED since 2026-10-30) ─────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON public.open_house_alerts TO service_role;

COMMENT ON TABLE public.open_house_alerts IS
  'Email-only weekly open house alerts. Written by /api/open-house-alerts, sent on Thursday by the nightly alerts worker.';
