/**
 * Market temperature for the dashboard: sales ÷ new listings (SNLR), CREA's bands.
 *
 *   under 40%  buyer's market     40–60%  balanced     over 60%  seller's market
 *
 * Counts come from region_market_temperature (migration 183), complete months only. Two
 * corrections happen here, so the SQL stays raw counts:
 *
 * 1. VOW undercount. The VOW sold feed captures ~85% of the sales the full MLS records (see
 *    marketAggregates.temperatureOf), while new listings come from the complete IDX feed. Raw
 *    SNLR therefore reads ~15% low and would call TRREB's balanced 2026 market "buyer's".
 *    Dividing sales by VOW_SALES_CAPTURE puts Toronto at ~46% (balanced), matching the board.
 *
 * 2. Noise. A community with 30 sales a month swings 36% → 82% → 42% month to month. Every
 *    point is a 3-month rolling window (sum of sales ÷ sum of new listings), and a window
 *    below the minimum sample is not drawn rather than drawn wrong.
 *
 * DATA FLOOR: `listings` is complete only from LISTINGS_COMPLETE_FROM (see migration 183), so
 * no window may start before it. The chart grows to 12 points by itself as months pass.
 *
 * Pure: unit-tested in marketTemperature.test.ts.
 */

export const LISTINGS_COMPLETE_FROM = "2026-04-01";
export const VOW_SALES_CAPTURE = 0.85;
export const WINDOW_MONTHS = 3;
/** Points shown at most (a year of 3-month windows). */
export const MAX_POINTS = 12;

// Minimum counts in one 3-month window. Below them a ratio is mostly noise.
export const MIN_WINDOW_SALES = 15;
export const MIN_WINDOW_LISTINGS = 30;

export const BUYER_BELOW = 40;
export const SELLER_ABOVE = 60;

export interface MonthCount {
  month: string; // YYYY-MM-01
  sales: number;
  newListings: number;
}

export interface TemperaturePoint {
  /** Last month of the window, YYYY-MM-01. */
  month: string;
  /** Corrected SNLR in percent, or null when the window is too thin. */
  snlr: number | null;
  sales: number;
  newListings: number;
}

export type MarketVerdict = "buyers" | "balanced" | "sellers";
export type MarketTrend = "heating" | "cooling" | "steady";

export interface MarketTemperature {
  points: TemperaturePoint[];
  /** The latest window, when its sample is big enough. */
  current: TemperaturePoint | null;
  verdict: MarketVerdict | null;
  /** Latest window vs the window three months earlier (±5 points = a real move). */
  trend: MarketTrend | null;
  /** Verdict of that earlier window, for "moved from balanced to buyer's". */
  previousVerdict: MarketVerdict | null;
}

export function verdictOf(snlr: number | null): MarketVerdict | null {
  if (snlr == null || !Number.isFinite(snlr)) return null;
  if (snlr < BUYER_BELOW) return "buyers";
  if (snlr > SELLER_ABOVE) return "sellers";
  return "balanced";
}

function windowSnlr(sales: number, listings: number): number | null {
  if (sales < MIN_WINDOW_SALES || listings < MIN_WINDOW_LISTINGS) return null;
  return Math.round((sales / VOW_SALES_CAPTURE / listings) * 1000) / 10;
}

/** Clean, ordered, de-duplicated months at or after the data floor. Bad rows are dropped. */
export function cleanMonths(rows: unknown): MonthCount[] {
  if (!Array.isArray(rows)) return [];
  const byMonth = new Map<string, MonthCount>();
  for (const r of rows as Record<string, unknown>[]) {
    const month = typeof r?.month === "string" ? r.month.slice(0, 7) + "-01" : null;
    const sales = Number(r?.sales);
    const newListings = Number(r?.new_listings ?? r?.newListings);
    if (!month || !/^\d{4}-\d{2}-01$/.test(month) || month < LISTINGS_COMPLETE_FROM) continue;
    if (!Number.isFinite(sales) || !Number.isFinite(newListings) || sales < 0 || newListings < 0) continue;
    byMonth.set(month, { month, sales: Math.round(sales), newListings: Math.round(newListings) });
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

function monthIndex(m: string): number {
  return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
}

/**
 * 3-month rolling points. A window needs three CONSECUTIVE months present: a gap (a month the
 * RPC did not return) breaks the window instead of silently stitching across it.
 */
export function rollingPoints(months: MonthCount[]): TemperaturePoint[] {
  const out: TemperaturePoint[] = [];
  for (let i = WINDOW_MONTHS - 1; i < months.length; i++) {
    const win = months.slice(i - WINDOW_MONTHS + 1, i + 1);
    const consecutive = win.every((m, k) => k === 0 || monthIndex(m.month) === monthIndex(win[k - 1].month) + 1);
    if (!consecutive) continue;
    const sales = win.reduce((s, m) => s + m.sales, 0);
    const newListings = win.reduce((s, m) => s + m.newListings, 0);
    out.push({ month: months[i].month, sales, newListings, snlr: windowSnlr(sales, newListings) });
  }
  return out.slice(-MAX_POINTS);
}

export function buildTemperature(rows: unknown): MarketTemperature {
  const points = rollingPoints(cleanMonths(rows));
  const last = points.at(-1) ?? null;
  const current = last && last.snlr != null ? last : null;
  const earlier = points.length > WINDOW_MONTHS ? points[points.length - 1 - WINDOW_MONTHS] : null;
  let trend: MarketTrend | null = null;
  if (current && earlier?.snlr != null) {
    const d = current.snlr! - earlier.snlr;
    trend = d >= 5 ? "heating" : d <= -5 ? "cooling" : "steady";
  }
  return {
    points,
    current,
    verdict: verdictOf(current?.snlr ?? null),
    trend,
    previousVerdict: verdictOf(earlier?.snlr ?? null),
  };
}

export const VERDICT_LABEL: Record<MarketVerdict, string> = {
  buyers: "Buyer's market",
  balanced: "Balanced market",
  sellers: "Seller's market",
};

const VERDICT_SHORT: Record<MarketVerdict, string> = { buyers: "buyer's", balanced: "balanced", sellers: "seller's" };

/** One plain sentence for the card. */
export function temperatureSentence(t: MarketTemperature): string {
  if (!t.verdict || !t.current) return "Too few sales in the last 3 months to read this market.";
  const moved = t.previousVerdict && t.previousVerdict !== t.verdict;
  const lead = moved
    ? `Moved from ${VERDICT_SHORT[t.previousVerdict!]} to ${VERDICT_SHORT[t.verdict]} in the last 3 months.`
    : t.trend === "heating"
      ? "Still " + VERDICT_SHORT[t.verdict] + ", but heating up."
      : t.trend === "cooling"
        ? "Still " + VERDICT_SHORT[t.verdict] + ", but cooling."
        : `A ${VERDICT_SHORT[t.verdict]} market${t.trend === "steady" ? ", and steady" : ""}.`;
  const tail =
    t.verdict === "buyers"
      ? " Buyers have room to negotiate."
      : t.verdict === "sellers"
        ? " Good homes sell fast, often over asking."
        : " Neither side has the edge.";
  return lead + tail;
}

/** Chart geometry: the y-axis spans 20–80% (values outside are clamped onto the edge). */
export const CHART_MIN = 20;
export const CHART_MAX = 80;

export function chartY(snlr: number, height: number): number {
  const v = Math.min(CHART_MAX, Math.max(CHART_MIN, snlr));
  return Math.round(((CHART_MAX - v) / (CHART_MAX - CHART_MIN)) * height * 10) / 10;
}

/** Polyline segments, split where a window is too thin, so no line is drawn across a gap. */
export function chartSegments(points: TemperaturePoint[], width: number, height: number): string[] {
  if (points.length === 0) return [];
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  const segs: string[] = [];
  let cur: string[] = [];
  points.forEach((p, i) => {
    if (p.snlr == null) {
      if (cur.length) segs.push(cur.join(" "));
      cur = [];
      return;
    }
    const x = points.length > 1 ? Math.round(i * step * 10) / 10 : width / 2;
    cur.push(`${x},${chartY(p.snlr, height)}`);
  });
  if (cur.length) segs.push(cur.join(" "));
  return segs;
}

/** "Nov 2026" from YYYY-MM-01 (UTC, so no timezone shifts the month). */
export function monthLabel(month: string): string {
  const d = new Date(`${month}T00:00:00Z`);
  return d.toLocaleDateString("en-CA", { month: "short", year: "numeric", timeZone: "UTC" }).replace(".", "");
}

/** The p_from the RPC should get: 14 months back (12 windows + 2 lead months), floored. */
export function temperatureFrom(nowMs: number): string {
  const d = new Date(nowMs);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (MAX_POINTS + WINDOW_MONTHS - 1), 1));
  const iso = start.toISOString().slice(0, 10);
  return iso < LISTINGS_COMPLETE_FROM ? LISTINGS_COMPLETE_FROM : iso;
}
