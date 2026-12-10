/**
 * Pure helpers for the dashboard's Today brief (components/dashboard/today). No React, no
 * fetches, so every label and edge case is unit-tested in node.
 *
 * All calendar logic runs in Ontario time. The server, the browser and the user can each sit
 * in a different zone, and "since Monday" must mean the Monday the user lived through.
 */

export const TODAY_TZ = "America/Toronto";

const DAY_MS = 86_400_000;

/** Y-M-D of an instant in Toronto — the calendar day, not a 24h window. */
function torontoDay(ms: number): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TODAY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** Whole calendar days between two instants, in Toronto (0 = same day). DST-safe: it
 *  compares dates, never divides a duration. */
export function torontoDaysBetween(earlierMs: number, laterMs: number): number {
  const a = torontoDay(earlierMs);
  const b = torontoDay(laterMs);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY_MS);
}

/** "WED, DEC 10" — the brief's dateline. */
export function todayDateline(nowMs: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TODAY_TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  })
    .format(new Date(nowMs))
    .replace(/\./g, "")
    .toUpperCase();
}

/**
 * When the last visit was, in words: "earlier today", "yesterday", "Monday" (within the past
 * week), else "Dec 2". A cutoff in the future (another device's clock ran fast) reads as
 * "earlier today" rather than a nonsense date.
 */
export function sinceWords(sinceMs: number, nowMs: number): string {
  const days = torontoDaysBetween(sinceMs, nowMs);
  if (days <= 0) return "earlier today";
  if (days === 1) return "yesterday";
  if (days < 7) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TODAY_TZ, weekday: "long" }).format(new Date(sinceMs));
  }
  return new Intl.DateTimeFormat("en-CA", { timeZone: TODAY_TZ, month: "short", day: "numeric" })
    .format(new Date(sinceMs))
    .replace(/\./g, "");
}

export type TodayMode =
  | { kind: "signedOut"; city: string }
  | { kind: "firstVisit" }
  | { kind: "returning"; sinceMs: number };

export interface TodayCounts {
  /** Saved-home events (sold, price drop, relisted…). Always exact. */
  updates: number;
  /** New listings in the user's markets. */
  newListings: number;
  /** True when `newListings` is a floor: the feed fetched a capped page. */
  newIsFloor: boolean;
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;
}

/**
 * The brief's headline. Counts lead because they answer the only question a returning user
 * has ("did anything happen?") before they read a single row.
 */
export function todayHeadline(mode: TodayMode, counts: TodayCounts, nowMs: number): string {
  const total = counts.updates + counts.newListings;
  const plus = counts.newIsFloor ? "+" : "";
  if (mode.kind === "signedOut") {
    return total === 0 ? `Nothing new in ${mode.city} this week` : `New in ${mode.city} this week`;
  }
  if (mode.kind === "firstVisit") {
    return total === 0 ? "Nothing new in the last 7 days" : "New in the last 7 days";
  }
  const since = sinceWords(mode.sinceMs, nowMs);
  if (total === 0) return `No changes since ${since}`;
  return `${total.toLocaleString("en-CA")}${plus} ${total === 1 && !plus ? "change" : "changes"} since ${since}`;
}

/** "2 saved-home updates · 14 new listings" — the line under the headline. Empty parts drop. */
export function todaySummary(counts: TodayCounts): string {
  const parts: string[] = [];
  if (counts.updates > 0) parts.push(plural(counts.updates, "saved-home update", "saved-home updates"));
  if (counts.newListings > 0) {
    const n = plural(counts.newListings, "new listing", "new listings");
    parts.push(counts.newIsFloor ? n.replace(" new", "+ new") : n);
  }
  return parts.join(" · ");
}

/**
 * One row per listing. A home can raise several signals at once (it is saved AND new to a
 * market, or a relist points at a key the new-listings query also returned); the brief shows
 * it once, under its most urgent signal. Stable: equal priorities keep their input order.
 */
export function dedupeByListing<T extends { listingKey: string; priority: number }>(items: T[]): T[] {
  const best = new Map<string, { item: T; index: number }>();
  items.forEach((item, index) => {
    const prev = best.get(item.listingKey);
    if (!prev || item.priority < prev.item.priority) best.set(item.listingKey, { item, index: prev?.index ?? index });
  });
  return [...best.values()].sort((a, b) => a.index - b.index).map((v) => v.item);
}

/**
 * How many new listings the user's markets have, never over-stated.
 *
 * Each region fetches one capped page plus the engine's `found` total. Markets can overlap (a
 * city and a neighbourhood inside it), so totals cannot simply be added: the same listing
 * would count twice. So:
 *   - every page complete → the unique rows we hold ARE the answer (exact);
 *   - one region, page capped → its `found` is exact for that one query;
 *   - several regions, any capped → the largest single total (or the unique rows, if more) is
 *     a true lower bound, shown with a "+".
 * `found` can be missing or nonsense (below the page length); then the page itself is used.
 * `uniqueShown` is the de-duplicated row count after saved homes were removed.
 */
export function countNewListings(
  regions: { returned: number; found: number | null | undefined; pageSize: number }[],
  uniqueShown: number
): { count: number; isFloor: boolean } {
  const validFound = (r: (typeof regions)[number]) =>
    typeof r.found === "number" && Number.isFinite(r.found) && r.found >= r.returned;
  // A page is incomplete when it came back full and the engine says (or may say) there is more.
  const incomplete = (r: (typeof regions)[number]) =>
    r.returned >= r.pageSize && (!validFound(r) || (r.found as number) > r.returned);
  if (!regions.some(incomplete)) return { count: uniqueShown, isFloor: false };

  if (regions.length === 1 && validFound(regions[0])) {
    // Exact: the engine's total, less the rows we dropped from the page (saved homes).
    const dropped = Math.max(0, regions[0].returned - uniqueShown);
    return { count: Math.max(uniqueShown, (regions[0].found as number) - dropped), isFloor: false };
  }
  const totals = regions.map((r) => (validFound(r) ? (r.found as number) : r.returned));
  return { count: Math.max(uniqueShown, ...totals), isFloor: true };
}
