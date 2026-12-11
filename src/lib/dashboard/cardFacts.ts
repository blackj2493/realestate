/**
 * Pure logic for the two facts on a dashboard home card:
 *
 *   1. Monthly cost — mortgage at today's 5-year fixed rate with 20% down over 25 years,
 *      plus property tax, plus condo fee. Every input is public (asking price, tax and fee
 *      on the listing, Bank of Canada rate), so it shows signed-out too.
 *   2. Sold nearby — the 10th–90th percentile band similar homes sold for in the last 12
 *      months, with the asking price placed on it. VOW-derived aggregate: consumers only.
 *
 * The band replaces "X% over our estimate": the estimate's median error is ~11.5% (16–20%
 * above $1.5M), so a percent verdict against it would be noise. Real sales are not.
 *
 * No I/O here; cardFactsServer.ts fetches, this decides. Unit-tested in cardFacts.test.ts.
 */

import { calculateCanadianMonthlyMortgage } from "@/lib/finance/canadianMortgage";
import { DEFAULT_AMORT_YEARS, DEFAULT_DOWN_PCT } from "@/lib/finance/dealInputs";
import {
  cityRegionLookupCandidates,
  fsaOf,
  isUnpriceableType,
  normalizePropertySubType,
  rawVariantsOf,
} from "@/lib/avm/normalizeType";

/** Below this the "price" is a lease, a parking spot or a data error. */
export const MIN_SALE_PRICE = 50_000;

/** A rung needs this many sales before its band means anything. */
export const MIN_RANGE_SALES = 5;

/** How far back comparable sales count. */
export const RANGE_WINDOW_DAYS = 365;

// Sanity bands for listing-entered numbers. Outside them the field is a typo (a tax of
// $4 or $400,000; a fee entered yearly as monthly), so the card leaves it out and says so
// rather than print a wrong total.
const TAX_MIN_SHARE = 0.001; // 0.1% of price a year
const TAX_MAX_SHARE = 0.03; // 3%
const FEE_MAX_SHARE = 0.005; // 0.5% of price a month

export interface MonthlyCost {
  total: number;
  mortgage: number;
  /** null when the listing has no usable tax figure. */
  tax: number | null;
  /** null when there is no fee (freehold) or the figure was unusable. */
  fee: number | null;
  downPct: number;
  amortYears: number;
  ratePct: number;
  /** The tax was missing or out of band, so `total` excludes it. */
  taxMissing: boolean;
}

function positive(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Annual tax when plausible for this price, else null. */
export function usableAnnualTax(taxAnnual: unknown, price: number): number | null {
  const t = positive(taxAnnual);
  if (t == null || price <= 0) return null;
  const share = t / price;
  return share >= TAX_MIN_SHARE && share <= TAX_MAX_SHARE ? t : null;
}

/** Monthly condo/POTL fee when plausible, else null. */
export function usableMonthlyFee(fee: unknown, price: number): number | null {
  const f = positive(fee);
  if (f == null || price <= 0) return null;
  return f <= price * FEE_MAX_SHARE ? f : null;
}

// A home mortgage payment is meaningless for these: commercial property is financed on
// other terms, and land / parking / lockers are not somewhere to live. Multiplexes stay in:
// people buy them to live in. Substring match, like normalizeType's unpriceable list.
const NOT_A_HOME = ["office", "retail", "industrial", "investment", "commercial", "sale of business", "vacant", "farm", "parking", "locker"];

/** True for a residential sub-type (unknown or empty counts as a home). */
export function isHomeSubType(subType: unknown): boolean {
  const s = typeof subType === "string" ? subType.trim().toLowerCase() : "";
  if (s === "land") return false;
  return !NOT_A_HOME.some((p) => s.includes(p));
}

/**
 * The card's monthly cost, or null when it does not apply: a non-home type, a lease, a price below
 * MIN_SALE_PRICE, or no usable rate. 20% down keeps it legal at every price (the minimum
 * above $1.5M) and needs no CMHC premium, so one rule fits every card.
 */
export function monthlyCost(input: {
  price: unknown;
  ratePct: unknown;
  taxAnnual?: unknown;
  monthlyFee?: unknown;
  forLease?: boolean;
  subType?: unknown;
}): MonthlyCost | null {
  const price = positive(input.price);
  const ratePct = positive(input.ratePct);
  if (!isHomeSubType(input.subType)) return null;
  if (input.forLease || price == null || price < MIN_SALE_PRICE || ratePct == null || ratePct > 25) return null;

  const downPct = DEFAULT_DOWN_PCT;
  const amortYears = DEFAULT_AMORT_YEARS;
  const mortgage = calculateCanadianMonthlyMortgage(price * (1 - downPct / 100), ratePct / 100, amortYears * 12);
  const annualTax = usableAnnualTax(input.taxAnnual, price);
  const tax = annualTax == null ? null : annualTax / 12;
  const fee = usableMonthlyFee(input.monthlyFee, price);
  return {
    total: Math.round(mortgage + (tax ?? 0) + (fee ?? 0)),
    mortgage: Math.round(mortgage),
    tax: tax == null ? null : Math.round(tax),
    fee: fee == null ? null : Math.round(fee),
    downPct,
    amortYears,
    ratePct,
    taxMissing: tax == null,
  };
}

/* ─────────────────────────── Sold nearby ─────────────────────────── */

export interface RangeRow {
  rung: "community" | "fsa";
  n: number;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
}

export interface SoldRange {
  rung: "community" | "fsa";
  n: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

/**
 * The finest rung with enough sales and a sane band (ordered, positive, not collapsed),
 * else null — the card then says there are too few sales rather than draw a fake bar.
 */
export function pickRange(rows: RangeRow[] | null | undefined): SoldRange | null {
  for (const rung of ["community", "fsa"] as const) {
    const r = rows?.find((x) => x.rung === rung);
    if (!r || !(r.n >= MIN_RANGE_SALES)) continue;
    const q = [r.p10, r.p25, r.p50, r.p75, r.p90].map(Number);
    if (q.some((v) => !Number.isFinite(v) || v <= 0)) continue;
    if (q.some((v, i) => i > 0 && v < q[i - 1])) continue;
    if (q[4] <= q[0]) continue; // every sale at one price: no band to place a dot on
    return { rung, n: r.n, p10: q[0], p25: q[1], p50: q[2], p75: q[3], p90: q[4] };
  }
  return null;
}

export type RangeVerdict = "below" | "inside" | "above";

/** Where the ask falls against the 10th–90th band. Only the tails are called out. */
export function rangeVerdict(ask: number, range: SoldRange): RangeVerdict {
  if (ask > range.p90) return "above";
  if (ask < range.p10) return "below";
  return "inside";
}

/**
 * Geometry for the bar, in percent of its width. The axis spans the band plus a margin,
 * widened to include an ask outside it, so the dot is always on the bar.
 */
export function rangeBar(ask: number, range: SoldRange): { bandLeft: number; bandRight: number; dot: number; medianAt: number } {
  const lo = Math.min(range.p10, ask);
  const hi = Math.max(range.p90, ask);
  const pad = (hi - lo) * 0.08 || hi * 0.05;
  const min = lo - pad;
  const span = hi + pad - min;
  const at = (v: number) => Math.round(((v - min) / span) * 1000) / 10;
  return { bandLeft: at(range.p10), bandRight: at(range.p90), dot: at(ask), medianAt: at(range.p50) };
}

/** Sold-price window start as YYYY-MM-DD. */
export function rangeCutoff(nowMs: number): string {
  return new Date(nowMs - RANGE_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Total-bedroom window for "similar": ±1 of the subject, none when unknown. */
export function bedsWindow(beds: unknown): { min: number | null; max: number | null } {
  const b = positive(beds);
  if (b == null || b > 20) return { min: null, max: null };
  const r = Math.round(b);
  return { min: Math.max(0, r - 1), max: r + 1 };
}

/** Short money for a card: $849K, $1.25M. */
export function shortMoney(v: number): string {
  if (v >= 1_000_000) return `$${(Math.round(v / 10_000) / 100).toFixed(2).replace(/\.?0+$/, "")}M`;
  return `$${Math.round(v / 1000).toLocaleString("en-CA")}K`;
}

/* ─────────────────────────── Cohort ─────────────────────────── */

/** A card's subject, as read from `listings` by cardFactsServer. */
export interface CardSubject {
  key: string;
  price: number | null;
  city: string | null;
  cityRegion: string | null;
  subType: string | null;
  beds: number | null;
  postalCode: string | null;
  taxAnnual: string | null;
  fee: string | null;
  forLease: boolean;
  active: boolean;
}

export interface Cohort {
  regions: string[];
  fsa: string;
  subTypes: string[];
  bedsMin: number | null;
  bedsMax: number | null;
  cutoff: string;
}

/** The cohort a subject's band comes from, or null when no band can apply. */
export function cohortFor(s: CardSubject, nowMs: number): Cohort | null {
  if (!s.active || s.forLease || s.price == null || s.price < MIN_SALE_PRICE) return null;
  return cohortForHome(s, nowMs);
}

/**
 * The comparable-sales cohort for any home, priced or not: the same community / FSA / type /
 * bedroom window a card uses. The dashboard's My home section has no asking price, so it
 * starts here. null when the type cannot be priced or the home has no area key.
 */
export function cohortForHome(
  s: { cityRegion: string | null; postalCode: string | null; subType: string | null; beds: number | null },
  nowMs: number
): Cohort | null {
  if (!s.subType || isUnpriceableType(s.subType)) return null;
  const regions = s.cityRegion ? cityRegionLookupCandidates(s.cityRegion) : [];
  const fsa = fsaOf(s.postalCode);
  if (regions.length === 0 && !fsa) return null;
  const subTypes = rawVariantsOf(normalizePropertySubType(s.subType), s.subType);
  if (subTypes.length === 0) return null;
  const beds = bedsWindow(s.beds);
  return { regions, fsa, subTypes, bedsMin: beds.min, bedsMax: beds.max, cutoff: rangeCutoff(nowMs) };
}
