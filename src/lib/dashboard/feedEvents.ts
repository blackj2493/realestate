/**
 * Saved-home events for the dashboard's Today brief: which ones are NEW on this visit.
 *
 * WHY. The watchlist only knows a saved home's CURRENT state (sold, cheaper than when saved,
 * going stale), not when that state began: dispositions carry no dates on purpose (sold
 * dates are VOW). Built from state alone, the brief said "6 changes since earlier today" for
 * homes that sold in November, on every visit, and the same homes showed again in the
 * watchlist below it (owner feedback 2026-12-11).
 *
 * HOW. Each event gets a stable key. The first visit that sees a key records it with that
 * visit's start time (`seen`, synced with the dashboard config). An event is in the brief
 * only on the visit that first saw it; after that it lives in the watchlist alone. A new
 * price drop is a new key (the price is part of it), so a second cut shows again.
 *
 * The first time this runs for an account (`seen` absent) every current event is recorded
 * as already seen, so the switch-over does not replay old sales as news.
 */

/** Event key → visit start (epoch ms) of the visit that first saw it. 0 = before tracking. */
export type SeenEvents = Record<string, number>;

/** More keys than this is a corrupt or hostile config; keep the newest. The config API caps a
 *  whole config at 32 KB, and 200 keys of ~30 bytes stay far inside that. */
export const MAX_SEEN_EVENTS = 200;

/**
 * Which of `keys` belong in the brief on this visit, and the record to store.
 * `changed` is false when the stored record is already right (no write needed).
 */
export function freshEvents(
  keys: readonly string[],
  seen: SeenEvents | undefined,
  visitStart: number
): { fresh: Set<string>; next: SeenEvents; changed: boolean } {
  const fresh = new Set<string>();
  const next: SeenEvents = {};
  if (seen === undefined) {
    for (const k of keys) next[k] = 0;
    return { fresh, next, changed: true };
  }
  let changed = false;
  for (const k of keys) {
    const at = seen[k];
    if (at === undefined) {
      next[k] = visitStart;
      fresh.add(k);
      changed = true;
    } else {
      next[k] = at;
      if (at >= visitStart) fresh.add(k);
    }
  }
  // Keys for homes no longer saved, or for a state that ended, are dropped.
  if (!changed && Object.keys(seen).length !== keys.length) changed = true;
  return { fresh, next, changed };
}

/** Parse a stored record: numbers only, at most MAX_SEEN_EVENTS (newest kept). */
export function normalizeSeenEvents(raw: unknown): SeenEvents | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= 0 && e[0].length <= 80
  );
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_SEEN_EVENTS));
}
