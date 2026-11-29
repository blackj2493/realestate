-- 179: price_alerts — "Email me new homes under $X in {city}", with an email address only.
--
-- WHY. The affordability calculator (/data/how-much-house-can-i-afford, #745) ends on a price
-- and a city. A link to the search answers today; this answers every day after it: the nightly
-- alerts worker (scripts/worker/alerts.ts, runPriceAlertsPhase) emails the new homes for sale in
-- the city at or under the price. No account, like listing_alerts (051) and address_watches
-- (077), and the same one-click unsubscribe (/api/listing-alerts/unsubscribe) stops it.
--
-- One alert per (email, city): a second sign-up for the same city replaces the price, because
-- the newest number is the reader's budget now. Written by /api/price-alerts with the service
-- role. No browser access.
--
-- last_notified_at is the watermark: listings that entered after it are new. NULL = not yet
-- seen by the worker, which seeds it silently so a new alert never mails a backlog.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.price_alerts (
  id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email            text        NOT NULL,              -- stored lowercased by the API
  city             text        NOT NULL,              -- display city, e.g. "Toronto" (areaFilter expands groups)
  max_price        integer     NOT NULL CHECK (max_price BETWEEN 50000 AND 20000000),
  source           text,                              -- where it was made, e.g. "affordability"
  status           text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unsubscribed')),
  last_notified_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS price_alerts_email_city ON public.price_alerts (email, city);
CREATE INDEX IF NOT EXISTS price_alerts_active ON public.price_alerts (status) WHERE status = 'active';

ALTER TABLE public.price_alerts ENABLE ROW LEVEL SECURITY;
-- No policies: anon and authenticated get nothing; the service role bypasses RLS.

-- ── Data API grants (REQUIRED since 2026-10-30) ─────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON public.price_alerts TO service_role;

COMMENT ON TABLE public.price_alerts IS
  'Email-only "new homes under $X in {city}" alerts. Written by /api/price-alerts, sent by the nightly alerts worker.';
