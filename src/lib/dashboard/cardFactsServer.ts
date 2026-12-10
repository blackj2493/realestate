/**
 * Server side of the dashboard card facts (monthly cost + sold-nearby band). See
 * cardFacts.ts for the rules; this file only fetches.
 *
 * The subject's facts are read from `listings` by key, never taken from the client: the
 * card cannot be fed a made-up price or postal code, and the search index does not carry
 * PostalCode at all (the FSA rung needs it).
 *
 * Sold bands are cached per COHORT (community spellings + FSA + type + bedroom window +
 * window start), not per listing, so a page of Vaughan detached 4-beds costs one query.
 * The cutoff is a calendar date, so the cache key rolls over once a day by itself.
 */

import { unstable_cache } from "next/cache";
import { getServiceRoleClient } from "@/lib/supabase/client";
import {
  MIN_SALE_PRICE,
  cohortFor,
  monthlyCost,
  pickRange,
  type CardSubject,
  type Cohort,
  type MonthlyCost,
  type RangeRow,
  type SoldRange,
} from "./cardFacts";
import { isTorontoArea } from "./budget";

/** The most cards one request may ask about (a full Show-more watchlist page fits). */
export const MAX_CARD_KEYS = 60;

const TERMINAL = new Set(["sold", "closed", "closed sale", "leased", "terminated", "expired", "suspended", "deleted"]);

export interface CardFacts {
  monthly: MonthlyCost | null;
  /** null: too few similar sales, an unpriceable type, or not an active sale. */
  range: SoldRange | null;
  /** The band lookup failed (DB error, function missing). The card must NOT then claim
   *  "too few sales" — it shows no band line at all. */
  rangeFailed?: true;
  /** In the City of Toronto: its land transfer tax counts in the card's budget check. */
  toronto?: true;
}

/** Read the subjects in one query. Unknown keys are simply absent from the map. */
export async function loadCardSubjects(keys: string[]): Promise<Map<string, CardSubject>> {
  const out = new Map<string, CardSubject>();
  if (keys.length === 0) return out;
  const sb = getServiceRoleClient();
  const { data, error } = await sb
    .from("listings")
    .select(
      "listing_key, list_price, city, city_region, property_sub_type, bedrooms_total, standard_status, " +
        "postal:full_payload->>PostalCode, tax:full_payload->>TaxAnnualAmount, " +
        "fee:full_payload->>AssociationFee, txn:full_payload->>TransactionType"
    )
    .in("listing_key", keys);
  if (error) throw new Error(`card facts: listings read failed: ${error.message}`);
  for (const r of (data ?? []) as unknown as Record<string, unknown>[]) {
    const status = String(r.standard_status ?? "").toLowerCase().trim();
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    out.set(String(r.listing_key), {
      key: String(r.listing_key),
      price: num(r.list_price),
      city: str(r.city),
      cityRegion: str(r.city_region),
      subType: str(r.property_sub_type),
      beds: num(r.bedrooms_total),
      postalCode: str(r.postal),
      taxAnnual: str(r.tax),
      fee: str(r.fee),
      forLease: String(r.txn ?? "").toLowerCase().includes("lease"),
      active: !TERMINAL.has(status),
    });
  }
  return out;
}

async function queryRange(c: Cohort): Promise<SoldRange | null> {
  const sb = getServiceRoleClient();
  const { data, error } = await sb.rpc("sold_price_range", {
    p_city_regions: c.regions,
    p_fsa: c.fsa,
    p_sub_types: c.subTypes,
    p_beds_min: c.bedsMin,
    p_beds_max: c.bedsMax,
    p_price_floor: MIN_SALE_PRICE,
    p_cutoff: c.cutoff,
  });
  // Throw so unstable_cache does not store a failure for 12 hours.
  if (error) throw new Error(`sold_price_range: ${error.message}`);
  return pickRange(data as RangeRow[] | null);
}

/** One cohort's band, cached 12h. Also used by the My home section (myHomeServer.ts). */
export function cachedRange(c: Cohort): Promise<SoldRange | null> {
  const key = JSON.stringify([c.regions, c.fsa, c.subTypes, c.bedsMin, c.bedsMax, c.cutoff]);
  return unstable_cache(() => queryRange(c), ["sold-price-range", "v1", key], { revalidate: 43_200 })();
}

/**
 * Facts for every requested key. `withRange` is false for non-consumers (VOW): they still
 * get the monthly cost, which is built from public inputs only. A failure on one cohort
 * leaves that card's band null; it never fails the batch.
 */
export async function buildCardFacts(
  keys: string[],
  opts: { ratePct: number; withRange: boolean; nowMs?: number }
): Promise<Record<string, CardFacts>> {
  const nowMs = opts.nowMs ?? Date.now();
  const subjects = await loadCardSubjects(keys);

  const FAILED = Symbol("failed");
  const ranges = new Map<string, Promise<SoldRange | null | typeof FAILED>>();
  const rangeFor = (s: CardSubject): Promise<SoldRange | null | typeof FAILED> => {
    if (!opts.withRange) return Promise.resolve(null);
    const c = cohortFor(s, nowMs);
    if (!c) return Promise.resolve(null);
    const k = JSON.stringify(c);
    if (!ranges.has(k)) {
      ranges.set(
        k,
        cachedRange(c).catch((e) => {
          console.warn("[cardFacts] range failed:", (e as Error)?.message ?? e);
          return FAILED;
        })
      );
    }
    return ranges.get(k)!;
  };

  const entries = await Promise.all(
    [...subjects.values()].map(async (s) => {
      const monthly = s.active
        ? monthlyCost({
            price: s.price,
            ratePct: opts.ratePct,
            taxAnnual: s.taxAnnual,
            monthlyFee: s.fee,
            forLease: s.forLease,
            subType: s.subType,
          })
        : null;
      const range = await rangeFor(s);
      const facts: CardFacts = range === FAILED ? { monthly, range: null, rangeFailed: true } : { monthly, range };
      if (isTorontoArea(s.city)) facts.toronto = true;
      return [s.key, facts] as const;
    })
  );
  return Object.fromEntries(entries);
}
