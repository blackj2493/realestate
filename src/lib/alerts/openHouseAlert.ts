/**
 * "Email me {city} open houses every Thursday" — the email-only open house alert (migration 180).
 *
 * Made on /open-houses/{city} (src/components/openHouses/OpenHouseAlertCapture.tsx), saved by
 * /api/open-house-alerts, sent on Thursday by runOpenHouseAlertsPhase (scripts/worker/alerts.ts).
 * Pure pieces shared by the route, the worker and the tests.
 */
import { STUDY_CITIES } from "@/lib/data/studyCities";
import { cityHubSlug } from "@/lib/listings/listingPath";
import type { OpenHouseSlot } from "@/lib/openHouses/format";

/** Listings per email. The rest are one click away on the city page. */
export const OPEN_HOUSE_ROWS = 12;
/** Soonest listings looked up per city: enough for OPEN_HOUSE_ROWS after sold ones drop out. */
export const OPEN_HOUSE_LOOKUP = 40;

/** The first `n` distinct listing keys, soonest open house first. */
export function soonestKeys(rows: OpenHouseRow[], n = OPEN_HOUSE_LOOKUP): string[] {
  const out: string[] = [];
  for (const r of [...rows].sort((a, b) => (a.start_at ?? a.open_date).localeCompare(b.start_at ?? b.open_date))) {
    if (!out.includes(r.listing_key)) out.push(r.listing_key);
    if (out.length >= n) break;
  }
  return out;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SOURCES = new Set(["open_houses"]);

export interface OpenHouseAlertInput {
  email: string;
  slug: string;
  city: string;
  source: string | null;
}

/** The body of a sign-up, checked: one of the 34 study cities and an email. Else the reason. */
export function parseOpenHouseAlert(body: unknown): OpenHouseAlertInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Valid email is required" };
  const raw = typeof b.city === "string" ? b.city.trim().toLowerCase() : "";
  const known = STUDY_CITIES.find((c) => c.slug === raw || c.city.toLowerCase() === raw);
  if (!known) return { error: "Unknown city" };
  const source = typeof b.source === "string" && SOURCES.has(b.source) ? b.source : null;
  return { email, slug: known.slug, city: known.city, source };
}

const torontoDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(d);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * On a Thursday in Toronto: today, and the window from today to Sunday. Any other day: null, so
 * the nightly worker sends this email once a week.
 */
export function thursdayWindow(now: Date = new Date()): { today: string; from: string; to: string } | null {
  const today = torontoDate(now);
  if (new Date(`${today}T12:00:00Z`).getUTCDay() !== 4) return null;
  return { today, from: today, to: addDays(today, 3) };
}

/** One open_houses row, as the worker reads it. */
export interface OpenHouseRow {
  listing_key: string;
  city: string | null;
  open_date: string;
  start_at: string | null;
  end_at: string | null;
  open_format: string | null;
  url: string | null;
}

/** The listing facts an email row shows (IDX/public fields only). */
export interface OpenHouseHome {
  listing_key: string;
  address: string;
  price: number | null;
  beds: number | null;
  baths: number | null;
  brokerage: string | null;
  /** Listing photo (PropTx MediaURL); null or absent when the feed has none. */
  thumb?: string | null;
}

export interface OpenHouseDay {
  date: string;
  items: { home: OpenHouseHome; slot: OpenHouseSlot }[];
}

/** Rows per hub slug: "Toronto C08" and "Toronto E01" both land under "toronto". */
export function rowsBySlug(rows: OpenHouseRow[]): Map<string, OpenHouseRow[]> {
  const out = new Map<string, OpenHouseRow[]>();
  for (const r of rows) {
    if (!r.city) continue;
    const slug = cityHubSlug(r.city);
    if (!slug) continue;
    out.set(slug, [...(out.get(slug) ?? []), r]);
  }
  return out;
}

/**
 * The email's days: the first `limit` homes (soonest open house first) that are still for sale,
 * each under every day it is open. `total` counts every home with an open house in the window,
 * the same count the city page shows.
 */
export function openHouseDays(
  rows: OpenHouseRow[],
  homes: Map<string, OpenHouseHome>,
  limit = OPEN_HOUSE_ROWS,
): { days: OpenHouseDay[]; total: number; shown: number } {
  const sorted = [...rows].sort((a, b) => (a.start_at ?? a.open_date).localeCompare(b.start_at ?? b.open_date));
  const order: string[] = [];
  for (const r of sorted) if (homes.has(r.listing_key) && !order.includes(r.listing_key)) order.push(r.listing_key);
  const keep = new Set(order.slice(0, limit));
  const byDay = new Map<string, OpenHouseDay["items"]>();
  for (const r of sorted) {
    if (!keep.has(r.listing_key)) continue;
    const slot: OpenHouseSlot = { date: r.open_date, startAt: r.start_at, endAt: r.end_at, virtual: /virtual/i.test(r.open_format ?? ""), url: r.url };
    byDay.set(r.open_date, [...(byDay.get(r.open_date) ?? []), { home: homes.get(r.listing_key)!, slot }]);
  }
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, items }));
  return { days, total: new Set(rows.map((r) => r.listing_key)).size, shown: keep.size };
}
