/**
 * Market Pulse read-outs (owner review 2026-12-11: "is this useful, can it be better").
 *
 * A monthly median of 20-40 sales moves with the MIX of homes that sold that month, not with
 * prices: a month of townhouses pulls it down, a month of detached homes pushes it up. So the
 * chart's main line is a 3-month rolling figure, the single months stay as faint dots, and the
 * card leads with three figures and one plain sentence instead of a line to interpret.
 *
 * Pure functions: the component renders, this file decides. Months are matched by LABEL,
 * never by array position, because price-trend omits months with no sales.
 */
import type { TrendPoint } from "@/lib/dashboard/marketAggregates";

export type PulseKey = "medianPrice" | "medianPpsf";

/** "2026-11" → "2026-09" etc. */
export function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split("-").map(Number);
  const idx = y * 12 + (m - 1) + by;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const valid = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v > 0;

/**
 * Each point's 3-month rolling value: the sales-weighted mean of the medians of that month and
 * the two before it (those present). Weighted, so a 4-sale month cannot swing the line. Null
 * when fewer than two of the three months have a value.
 */
export function rollingSeries(points: TrendPoint[], key: PulseKey): (number | null)[] {
  const byMonth = new Map(points.map((p) => [p.month, p]));
  return points.map((p) => {
    let sum = 0;
    let weight = 0;
    let months = 0;
    for (let k = 0; k < 3; k++) {
      const q = byMonth.get(shiftMonth(p.month, -k));
      const v = q?.[key];
      if (!q || !valid(v)) continue;
      const w = Math.max(1, q.sales);
      sum += v * w;
      weight += w;
      months++;
    }
    return months >= 2 ? Math.round(sum / weight) : null;
  });
}

/** Mean sales per month over the last 3 calendar months that end at the latest point. */
function salesOver(points: TrendPoint[], endMonth: string): number | null {
  const byMonth = new Map(points.map((p) => [p.month, p.sales]));
  const months = [0, -1, -2].map((k) => shiftMonth(endMonth, k));
  // A month missing from the series had no sales (price-trend omits it), but a window that
  // starts before the series does is unknown, not zero.
  const first = points[0]?.month;
  if (!first || months.some((m) => m < first)) return null;
  return months.reduce((s, m) => s + (byMonth.get(m) ?? 0), 0) / 3;
}

export interface PulseFigures {
  /** Latest 3-month rolling value of the chosen metric. */
  latest: number | null;
  /** Its change vs the same 3 months a year earlier, in %. */
  changePct: number | null;
  /** Mean sales per month, last 3 months. */
  salesPerMonth: number | null;
  /** That vs the same 3 months a year earlier, in %. */
  salesChangePct: number | null;
}

export function pulseFigures(points: TrendPoint[], key: PulseKey): PulseFigures {
  if (points.length === 0) return { latest: null, changePct: null, salesPerMonth: null, salesChangePct: null };
  const rolling = rollingSeries(points, key);
  const last = points[points.length - 1].month;
  const latest = rolling[rolling.length - 1];
  const yearAgoIdx = points.findIndex((p) => p.month === shiftMonth(last, -12));
  const yearAgo = yearAgoIdx >= 0 ? rolling[yearAgoIdx] : null;
  const changePct = latest != null && yearAgo != null ? ((latest - yearAgo) / yearAgo) * 100 : null;
  const salesPerMonth = salesOver(points, last);
  const salesYearAgo = salesOver(points, shiftMonth(last, -12));
  const salesChangePct =
    salesPerMonth != null && salesYearAgo != null && salesYearAgo > 0
      ? ((salesPerMonth - salesYearAgo) / salesYearAgo) * 100
      : null;
  return { latest, changePct, salesPerMonth, salesChangePct };
}

/** Changes under these read as "about the same", in the sentence and in the figure colours. */
export const FLAT_PRICE_PCT = 2;
export const FLAT_SALES_PCT = 10;

/** Below this, the line is mostly noise and the card says so. */
export const THIN_SALES_PER_MONTH = 8;

/**
 * One plain sentence: "Detached prices in Barrhaven are down 2.2% from a year ago. More homes
 * are selling than a year ago." A change under 2% reads as flat; a sales change under 10% as
 * about the same.
 */
export function pulseSentence(f: PulseFigures, what: string, area: string, key: PulseKey): string | null {
  const parts: string[] = [];
  const noun = key === "medianPrice" ? `${what} prices` : `${what} prices per square foot`;
  if (f.changePct != null) {
    const pct = Math.abs(f.changePct).toFixed(1);
    parts.push(
      Math.abs(f.changePct) < FLAT_PRICE_PCT
        ? `${noun} in ${area} are about the same as a year ago.`
        : `${noun} in ${area} are ${f.changePct > 0 ? "up" : "down"} ${pct}% from a year ago.`
    );
  }
  if (f.salesChangePct != null) {
    parts.push(
      Math.abs(f.salesChangePct) < FLAT_SALES_PCT
        ? "About as many homes are selling as a year ago."
        : f.salesChangePct > 0
          ? "More homes are selling than a year ago."
          : "Fewer homes are selling than a year ago."
    );
  }
  if (parts.length === 0) return null;
  const s = parts.join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The type chips. Keys are propertyTypes.ts keys; "" is every type. */
export const PULSE_TYPES: { key: string; label: string; what: string }[] = [
  { key: "", label: "All", what: "home" },
  { key: "detached", label: "Detached", what: "detached" },
  { key: "semi", label: "Semi", what: "semi-detached" },
  { key: "town", label: "Town", what: "townhouse" },
  { key: "condo", label: "Condo", what: "condo" },
];

/** The chip to open on: the user's single lens type when it is one of the chips, else All. */
export function defaultPulseType(lensTypes: string[] | undefined): string {
  return lensTypes?.length === 1 && PULSE_TYPES.some((t) => t.key === lensTypes[0]) ? lensTypes[0] : "";
}
