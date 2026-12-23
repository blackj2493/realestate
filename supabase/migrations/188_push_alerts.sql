-- 188 — Phone and desktop push alerts for saved homes.
--
-- WHY. Saved-home news reaches a reader by email only. A price drop on a home somebody saved is
-- the one message worth a phone notification, so the reader can turn it on per device.
--
-- push_subscriptions: one row per browser that said yes. Written by /api/push (user id from the
--   session). `endpoint` is a capability URL: anyone holding it plus the keys could message that
--   browser, so no client role can read this table.
-- push_outbox: saved-home events waiting for the morning. The nightly digest run finds them at
--   about 02:00 Toronto (scripts/worker/pushEnqueue.ts); scripts/worker/pushSend.ts delivers them
--   after 08:00, one notification per person. UNIQUE (user_id, event_key) is the dedupe: the digest
--   re-finds an event every night until its email goes out, and a push must happen once.
--
-- Service role only. Safe to re-run.
-- Reversible: SELECT cron.unschedule('dispatch-morning-push'); DROP TABLE push_outbox, push_subscriptions.

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  endpoint    text        NOT NULL UNIQUE CHECK (length(endpoint) <= 2048),
  p256dh      text        NOT NULL CHECK (length(p256dh) <= 200),
  auth        text        NOT NULL CHECK (length(auth) <= 100),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON public.push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS public.push_outbox (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  event_key   text        NOT NULL,
  event       jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  UNIQUE (user_id, event_key)
);
CREATE INDEX IF NOT EXISTS push_outbox_waiting ON public.push_outbox (created_at) WHERE sent_at IS NULL;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions, public.push_outbox FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions, public.push_outbox TO service_role;

COMMENT ON TABLE public.push_subscriptions IS
  'Browsers that asked for saved-home push alerts (migration 188). Written by /api/push. Service-role only.';
COMMENT ON TABLE public.push_outbox IS
  'Saved-home events waiting for, or sent by, the morning push (migration 188). Service-role only.';

-- 13:30 UTC = 08:30 Toronto in winter, 09:30 in summer. Same Vault token and helper as 127/128;
-- cron.schedule upserts on the name.
SELECT cron.schedule('dispatch-morning-push', '30 13 * * *',
                     $job$SELECT public.dispatch_github_workflow('morning-push.yml')$job$);
