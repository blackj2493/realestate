/**
 * Chart models for the embeddable city charts: the exact numbers each /data city page
 * already publishes, cut down to what one image shows. Pure — the pages and the image
 * route build the same model from the same inputs, so the image never shows a figure the
 * page does not, and both drop a chart under the same sample floors:
 *
 *   median-price  /data/housing-market/{city}: buildOutlook().series, shown when it has
 *                 6+ months (the MonthlyMarketCharts rule).
 *   days-to-sell  /data/days-on-market/{city}: buildSellingTime().stats.rank (50+ sales in
 *                 12 months per city, 5+ cities ranked).
 *   best-month    /data/days-on-market/{city}: buildSellingTime().months (all 24 months
 *                 present, 30+ sales in every calendar month).
 */
import type { MarketOutlook } from "@/lib/data/marketOutlook";
import type { SellingTime } from "@/lib/data/sellingTime";
import { EMBED_METRIC_DEFS, addMonths, torontoMonth, ymLabel, type EmbedMetric } from "@/lib/embed/charts";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface Base {
  metric: EmbedMetric;
  city: string;
  slug: string;
  title: string;
  subtitle: string;
  /** The months the chart covers, in words — drawn on the image and used in the alt text. */
  period: string;
  /** "Updated December 14, 2026". */
  updatedLabel: string;
}

export interface LineModel extends Base {
  kind: "line";
  points: { label: string; tick: string; value: number }[];
}

export interface ColumnsModel extends Base {
  kind: "columns";
  bars: { label: string; value: number; strong: boolean }[];
}

export interface RankModel extends Base {
  kind: "rank";
  rows: { position: number; label: string; value: number; me: boolean }[];
  /** Total number of ranked cities. */
  of: number;
}

export type ChartModel = LineModel | ColumnsModel | RankModel;

const MIN_LINE_POINTS = 6;

export function medianPriceModel(city: string, slug: string, outlook: MarketOutlook | null): LineModel | null {
  const s = outlook?.series ?? [];
  if (!outlook || s.length < MIN_LINE_POINTS) return null;
  const first = s[0];
  const last = s[s.length - 1];
  return {
    kind: "line",
    metric: "median-price",
    city,
    slug,
    title: EMBED_METRIC_DEFS["median-price"].title(city),
    subtitle: `All home types. Latest month: $${Math.round(last.medianPrice).toLocaleString("en-CA")}.`,
    period: `${ymLabel(first.month)} to ${ymLabel(last.month)}`,
    updatedLabel: `Updated ${outlook.updatedLabel}`,
    points: s.map((p) => ({ label: p.label, tick: `${SHORT[Number(p.month.slice(5, 7)) - 1]} ${p.month.slice(2, 4)}`, value: p.medianPrice })),
  };
}

/** Most rows one image shows; with more ranked cities the chart keeps the ends and the neighbours. */
const RANK_ROWS = 9;

/** Which ranked rows to draw: all of them when they fit, else the fastest, the slowest and this city with its neighbours. */
export function rankWindow(n: number, me: number, max = RANK_ROWS): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const keep = new Set<number>([0, n - 1]);
  const around = max - 2;
  let lo = Math.max(1, me - Math.floor((around - 1) / 2));
  let hi = lo + around - 1;
  if (hi > n - 2) {
    hi = n - 2;
    lo = hi - around + 1;
  }
  for (let i = lo; i <= hi; i++) keep.add(i);
  return [...keep].sort((a, b) => a - b);
}

export function daysToSellModel(city: string, slug: string, selling: SellingTime | null): RankModel | null {
  const rank = selling?.stats.rank;
  if (!selling || !rank || rank.cities.length === 0) return null;
  const meIdx = rank.position - 1;
  const rows = rankWindow(rank.cities.length, meIdx).map((i) => ({
    position: i + 1,
    label: rank.cities[i].city,
    value: rank.cities[i].days,
    me: i === meIdx,
  }));
  return {
    kind: "rank",
    metric: "days-to-sell",
    city,
    slug,
    title: EMBED_METRIC_DEFS["days-to-sell"].title(city),
    subtitle: `Median days on market, homes sold in the last 12 months. ${city} is number ${rank.position} of ${rank.of} cities, fastest first.`,
    period: `12 months to ${selling.updatedLabel}`,
    updatedLabel: `Updated ${selling.updatedLabel}`,
    rows,
    of: rank.of,
  };
}

export function bestMonthModel(city: string, slug: string, selling: SellingTime | null): ColumnsModel | null {
  const months = selling?.months;
  if (!selling || !months || months.length !== 12) return null;
  // The same window as salesByCalendarMonth: the 24 full months before the current Toronto month.
  const to = addMonths(torontoMonth(selling.updatedIso), -1);
  const from = addMonths(to, -23);
  const top3 = new Set([...months].sort((a, b) => b.sales - a.sales).slice(0, 3).map((m) => m.month));
  return {
    kind: "columns",
    metric: "best-month",
    city,
    slug,
    title: EMBED_METRIC_DEFS["best-month"].title(city),
    subtitle: "All home types, each calendar month counted over the last 2 years. The 3 busiest months are darker.",
    period: `${ymLabel(from)} to ${ymLabel(to)}`,
    updatedLabel: `Updated ${selling.updatedLabel}`,
    bars: months.map((m) => ({ label: SHORT[m.month - 1], value: m.sales, strong: top3.has(m.month) })),
  };
}
