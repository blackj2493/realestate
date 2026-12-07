-- 181_pg_cron_ghost_reconcile_nightly.sql
--
-- Nightly dispatch of ghost-reconcile-nightly.yml (the reconcile without the vault sweep),
-- Monday to Saturday at 05:30 UTC, after the daily sync. Sunday keeps the full weekly run
-- (dispatch-ghost-reconcile, 08:00, migration 128).
--
-- WHY. The daily delta sync misses most expiries and terminations; only the weekly
-- reconcile removed them, so the market board's active counts climbed all week and fell
-- 6-10% every Monday, and departed listings stayed "for sale" on the site for up to 7 days.
-- 2026-12-07: 27,520 → 24,912 across the 15 board markets, the drift-cohort canary's trip.
--
-- Same Vault token and helper as 127/128. cron.schedule upserts on the name, so re-running
-- this file retimes rather than duplicates. The server clock is UTC.

SELECT cron.schedule('dispatch-ghost-reconcile-nightly', '30 5 * * 1-6',
                     $job$SELECT public.dispatch_github_workflow('ghost-reconcile-nightly.yml')$job$);
