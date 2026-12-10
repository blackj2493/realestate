/**
 * Pure helpers for the nightly campaign-history refresh (refreshCampaignHistory.ts).
 *
 * Kept free of I/O so the run's stop rules — the deadline, the feed circuit breaker and
 * "did this row actually refresh" — are unit-tested without the feed or the database.
 */

export interface RefreshOptions {
  apply: boolean;
  /** Refresh ledger rows whose fetched_at is older than this. */
  staleHours: number;
  /** Hard cap on properties per run (0 = no cap). */
  limit: number;
  /** Parallel feed workers. */
  concurrency: number;
  /** Pause after each property, per worker. */
  delayMs: number;
  /** Stop picking up new work at this UTC wall-clock time (HH:MM). */
  deadlineUtc: string;
  /** Abort the run after this many failed feed calls in a row. */
  maxConsecutiveMisses: number;
}

export const DEFAULT_OPTIONS: RefreshOptions = {
  apply: false,
  staleHours: 20,
  limit: 0,
  concurrency: 3,
  delayMs: 100,
  deadlineUtc: '11:00',
  maxConsecutiveMisses: 25,
};

function intFlag(argv: string[], name: string, fallback: number, min: number): number {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const n = parseInt(hit.slice(name.length + 3), 10);
  if (!Number.isFinite(n) || n < min) throw new Error(`--${name} must be an integer >= ${min}`);
  return n;
}

export function parseRefreshArgs(argv: string[]): RefreshOptions {
  const deadline = argv.find((a) => a.startsWith('--deadline-utc='))?.slice('--deadline-utc='.length)
    ?? DEFAULT_OPTIONS.deadlineUtc;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline)) throw new Error('--deadline-utc must be HH:MM (UTC)');
  return {
    apply: argv.includes('--apply'),
    staleHours: intFlag(argv, 'stale-hours', DEFAULT_OPTIONS.staleHours, 1),
    limit: intFlag(argv, 'limit', DEFAULT_OPTIONS.limit, 0),
    concurrency: intFlag(argv, 'concurrency', DEFAULT_OPTIONS.concurrency, 1),
    delayMs: intFlag(argv, 'delay-ms', DEFAULT_OPTIONS.delayMs, 0),
    deadlineUtc: deadline,
    maxConsecutiveMisses: intFlag(argv, 'max-misses', DEFAULT_OPTIONS.maxConsecutiveMisses, 1),
  };
}

/**
 * The next occurrence of HH:MM UTC strictly after `startMs`. A run started at 05:10 with a
 * 11:00 deadline stops at 11:00 the same day; a manual run started at 14:00 gets until 11:00
 * tomorrow (the --limit / workflow timeout bound it long before that).
 */
export function deadlineAfter(startMs: number, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(startMs);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m);
  if (at <= startMs) at += 86_400_000;
  return at;
}

/**
 * True when the ledger row now carries a fetch from this run. When the feed fails or comes back
 * empty for an address with a richer prior, refreshCampaignHistoryForListing keeps the prior
 * row (never-regress), so its fetched_at stays old — counted as a miss, retried tomorrow.
 */
export function wasRefreshed(fetchedAt: string | null | undefined, runStartMs: number): boolean {
  if (!fetchedAt) return false;
  const t = Date.parse(fetchedAt);
  return Number.isFinite(t) && t >= runStartMs;
}
