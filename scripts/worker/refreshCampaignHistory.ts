/**
 * Nightly refresh of the campaign-history ledger for every active for-sale property.
 *
 * WHY THIS EXISTS
 * ───────────────
 * `property_campaign_history` (the relist chain behind True DOM) was only refreshed on two
 * paths: the core sync, for listings in the ModificationTimestamp delta (~5.5k/day), and
 * getListingDetail / saleRecord, when someone opens a page and the row is past its 24h TTL.
 * Listings that are stable in the feed therefore refreshed only when a visitor or a crawler
 * happened to open them. region_dom_distribution() reads this ledger directly, so the market
 * True DOM medians moved with crawl traffic, not with the market: on 2026-12-09 a crawl
 * re-fetched ~65k rows in ten hours and every large market's median jumped 10-17% overnight
 * (Ajax 54 → 68), tripping the data-health drift canary. Stale rows also under-state True DOM,
 * because a relist the ledger has not seen yet is missing from the chain.
 *
 * This job walks the active set oldest-fetched first and re-runs the same
 * refreshCampaignHistoryForListing the page uses, so every active row is at most a day old
 * by the time daily-metrics snapshots the medians (11:35 UTC).
 *
 * FEED BUDGET (CLAUDE.md §4)
 * ──────────────────────────
 * One VOW address query per property (~50-250 ms each, measured 2026-12-10). The run is
 * bounded four ways: --concurrency workers with a --delay-ms pause each, a --deadline-utc
 * wall clock, an optional --limit, and a circuit breaker — --max-misses failed feed calls IN
 * A ROW (reported through onFeedError, since the refresh itself never throws) means the feed
 * is down or refusing us, and the run aborts (exit 1) instead of hammering it.
 *
 * Only the ledger is written. The flat true_dom column and Typesense TrueDom are re-floored
 * from this ledger by the daily sync's "Re-floor Active True DOM" step the next night.
 *
 * Usage:
 *   npx tsx scripts/worker/refreshCampaignHistory.ts                 # dry run: counts only
 *   npx tsx scripts/worker/refreshCampaignHistory.ts --apply --limit=200
 *   npx tsx scripts/worker/refreshCampaignHistory.ts --apply         # nightly
 * Flags: --stale-hours=20 --concurrency=3 --delay-ms=100 --deadline-utc=11:00 --max-misses=25
 * Env: DATABASE_URL (Session pooler), NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *      PROPTX_VOW_TOKEN.
 */
import 'dotenv/config';
import { Client as PgClient } from 'pg';
import { refreshCampaignHistoryForListing } from '@/lib/campaignHistory/store';
import { CAMPAIGN_FIELDS } from '@/lib/campaignHistory/fetch';
import { normalizeCampaign, type RawVowCampaign } from '@/lib/campaignHistory/normalize';
import { deadlineAfter, parseRefreshArgs, wasRefreshed } from './campaignRefreshPlan';

// Same terminal list and active predicate as refloor-active-true-dom.ts / the region RPCs.
// list_price >= 50000 keeps it to for-sale listings (leases sit far below it). Orphaned rows
// (gone from the feed per ghost-reconcile) are skipped: they would only spend feed calls.
const TERMINAL_STATUSES = ['sold', 'closed', 'closed sale', 'leased', 'terminated', 'expired', 'suspended'];

// One row per property (newest listing wins, as in region_dom_distribution), keyed and
// filtered on flat columns first; full_payload is detoasted only for the stale rows that
// survive, and only the campaign fields are shipped back.
const TARGETS_SQL = `
  WITH active AS (
    SELECT DISTINCT ON (l.property_hash) l.listing_key, l.property_hash, h.fetched_at
    FROM listings l
    LEFT JOIN property_campaign_history h ON h.property_hash = l.property_hash
    WHERE l.list_price >= 50000
      AND l.original_entry_timestamp IS NOT NULL
      AND l.standard_status IS NOT NULL
      AND l.standard_status <> ALL($1::text[])
      AND NOT coalesce(l.is_orphaned, false)
      AND l.property_hash IS NOT NULL AND l.property_hash <> ''
    ORDER BY l.property_hash, l.original_entry_timestamp DESC, l.listing_key DESC
  )
  SELECT a.property_hash,
         (SELECT jsonb_object_agg(k, l.full_payload -> k)
            FROM unnest($3::text[]) k
           WHERE l.full_payload ? k) AS payload
  FROM active a
  JOIN listings l ON l.listing_key = a.listing_key
  WHERE a.fetched_at IS NULL OR a.fetched_at < now() - make_interval(hours => $2::int)
  ORDER BY a.fetched_at ASC NULLS FIRST
  LIMIT $4`;

const COUNT_SQL = `
  WITH active AS (
    SELECT DISTINCT ON (l.property_hash) l.property_hash, h.fetched_at
    FROM listings l
    LEFT JOIN property_campaign_history h ON h.property_hash = l.property_hash
    WHERE l.list_price >= 50000
      AND l.original_entry_timestamp IS NOT NULL
      AND l.standard_status IS NOT NULL
      AND l.standard_status <> ALL($1::text[])
      AND NOT coalesce(l.is_orphaned, false)
      AND l.property_hash IS NOT NULL AND l.property_hash <> ''
    ORDER BY l.property_hash, l.original_entry_timestamp DESC, l.listing_key DESC
  )
  SELECT count(*)::int AS active,
         count(*) FILTER (WHERE fetched_at IS NULL)::int AS missing,
         count(*) FILTER (WHERE fetched_at < now() - make_interval(hours => $2::int))::int AS stale
  FROM active`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main() {
  const opts = parseRefreshArgs(process.argv.slice(2));
  const startMs = Date.now();
  const deadlineMs = deadlineAfter(startMs, opts.deadlineUtc);

  const cs = (process.env.DATABASE_URL || '').trim();
  if (!cs) throw new Error('DATABASE_URL (Session pooler) is required');

  const pg = new PgClient({ connectionString: cs });
  await pg.connect();
  let targets: { property_hash: string; payload: Record<string, unknown> | null }[];
  try {
    // The enumeration joins ~250k listings rows; the pooler's default timeout is too short.
    await pg.query("SET statement_timeout TO '10min'");
    const { rows: [c] } = await pg.query<{ active: number; missing: number; stale: number }>(
      COUNT_SQL, [TERMINAL_STATUSES, opts.staleHours]
    );
    console.log(`Active for-sale properties: ${c.active} (no ledger row: ${c.missing}, older than ${opts.staleHours}h: ${c.stale})`);
    if (!opts.apply) {
      console.log('Dry run: no feed calls, no writes. Re-run with --apply.');
      return;
    }
    const limit = opts.limit > 0 ? opts.limit : null; // LIMIT NULL = no limit
    ({ rows: targets } = await pg.query(TARGETS_SQL, [TERMINAL_STATUSES, opts.staleHours, CAMPAIGN_FIELDS, limit]));
  } finally {
    await pg.end();
  }

  const vowToken = (process.env.PROPTX_VOW_TOKEN || '').trim();
  if (!vowToken) throw new Error('PROPTX_VOW_TOKEN is required with --apply');
  // Dynamic: client.ts captures SUPABASE_SERVICE_ROLE_KEY at module load.
  const { getServiceRoleClient } = await import('@/lib/supabase/client');
  const supabase = getServiceRoleClient();

  console.log(
    `Refreshing ${targets.length} properties, ${opts.concurrency} workers, ${opts.delayMs}ms pause, ` +
    `deadline ${new Date(deadlineMs).toISOString()}`
  );

  let next = 0;
  let refreshed = 0;
  let missed = 0;
  let skipped = 0;
  let feedErrors = 0;
  let consecutiveFeedErrors = 0;
  // Widened on purpose: the workers set it, and TS narrows a `let` to its initializer.
  let stopReason = 'done' as 'done' | 'deadline' | 'feed';

  async function worker() {
    while (stopReason === 'done' && next < targets.length) {
      if (Date.now() >= deadlineMs) { stopReason = 'deadline'; return; }
      const t = targets[next++];
      const raw = t.payload ?? {};
      if (!raw['StreetNumber'] || !raw['StreetName']) { skipped++; continue; } // no address → no feed query
      let feedFailed = false;
      const row = await refreshCampaignHistoryForListing(supabase, {
        propertyHash: t.property_hash,
        addr: {
          StreetNumber: raw['StreetNumber'],
          StreetName: raw['StreetName'],
          City: raw['City'],
          UnitNumber: raw['UnitNumber'],
          PropertySubType: raw['PropertySubType'],
        },
        subjectEvent: normalizeCampaign(raw as RawVowCampaign),
        vowToken,
        nowMs: Date.now(),
        ttlHours: opts.staleHours,
        onFeedError: () => { feedFailed = true; },
      });
      if (wasRefreshed(row?.fetched_at, startMs)) refreshed++;
      else missed++;
      if (feedFailed) {
        feedErrors++;
        if (++consecutiveFeedErrors >= opts.maxConsecutiveMisses) { stopReason = 'feed'; return; }
      } else {
        consecutiveFeedErrors = 0;
      }
      const done = refreshed + missed + skipped;
      if (done % 1000 === 0) console.log(`  …${done}/${targets.length} (refreshed ${refreshed}, missed ${missed}, feed errors ${feedErrors})`);
      if (opts.delayMs > 0) await sleep(opts.delayMs);
    }
  }

  await Promise.all(Array.from({ length: opts.concurrency }, worker));

  const mins = ((Date.now() - startMs) / 60_000).toFixed(1);
  console.log(`\nRefreshed ${refreshed}, missed ${missed} (feed errors ${feedErrors}), skipped (no address) ${skipped}, left ${targets.length - next} — ${mins} min`);
  if (stopReason === 'deadline') console.log(`Stopped at the ${opts.deadlineUtc} UTC deadline; the oldest rows went first, the rest wait for tomorrow.`);
  if (stopReason === 'feed') {
    console.error(`❌ ${opts.maxConsecutiveMisses} feed calls in a row failed — the VOW feed is down or refusing us. Aborted.`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('CRASH:', (e as Error)?.message ?? e);
  process.exit(1);
});
