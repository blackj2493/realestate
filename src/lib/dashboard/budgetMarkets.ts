/**
 * Budget by market â€” what a saved budget buys in EACH market the user follows.
 *
 * Why this exists (2026-12-10): the budget card answered "how much can I borrow?" and
 * named only the first saved market ("You can likely buy in Barrhaven up to $1.3M"), even
 * though the price does not depend on the market (only Toronto's land transfer tax does).
 * The question the dashboard should answer is "what does that buy where I am looking?",
 * per market. So, for every saved region:
 *
 *   Barrhaven - Half Moon Bay   212 of 260 homes for sale Â· mostly detached   â†’ map
 *
 * Counts are Typesense `found` totals over the IDX `properties` collection (per_page 0):
 * counting is not displaying listings, so the 100-row cap does not apply (same reasoning as
 * fetchRegionStats). All deterministic (CLAUDE.md Â§4). Homes only, for sale only: the same
 * homesOnlyClause the dashboard boards use, so the denominator matches "homes for sale".
 */

import { searchListings } from "@/lib/typesense/client";
import { areaFilter, regionMapHref } from "./area";
import { homesOnlyClause, PROPERTY_TYPE_OPTIONS } from "./propertyTypes";
import { budgetSummary, isTorontoArea, type Budget } from "./budget";

export interface BudgetMarketFit {
  region: string;
  /** The max price for THIS market (Toronto adds its land transfer tax, so it is lower). */
  maxPrice: number;
  /** Homes for sale in the market. */
  total: number;
  /** Homes for sale at or under maxPrice. */
  fits: number;
  /** "mostly detached", "mostly townhouses and condos", "a mix of types", or null (none fit). */
  mix: string | null;
}

/** Plural, lower-case names for the mix line. Keyed by PROPERTY_TYPE_OPTIONS key. */
const MIX_NAME: Record<string, string> = {
  detached: "detached",
  semi: "semis",
  town: "townhouses",
  condo: "condos",
  link: "links",
  multiplex: "multiplexes",
  vacant: "land",
};

/** One dominant type at this share or more reads "mostly X". */
export const MIX_ONE = 0.6;
/** Two types that together reach MIX_ONE, each at least this share, read "mostly X and Y". */
export const MIX_TWO_EACH = 0.2;

/**
 * Turn a PropertySubType facet (raw TRREB spellings â†’ count) into one short phrase.
 * Unknown sub-types count toward the total but never name the mix.
 */
export function typeMix(facet: Record<string, number> | undefined): string | null {
  if (!facet) return null;
  const byKey = new Map<string, number>();
  let total = 0;
  for (const [value, count] of Object.entries(facet)) {
    if (!(count > 0)) continue;
    total += count;
    const opt = PROPERTY_TYPE_OPTIONS.find((o) => o.variants.includes(value));
    if (opt) byKey.set(opt.key, (byKey.get(opt.key) ?? 0) + count);
  }
  if (total === 0) return null;
  const ranked = [...byKey.entries()].sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (first && first[1] / total >= MIX_ONE) return `mostly ${MIX_NAME[first[0]]}`;
  if (
    first &&
    second &&
    first[1] / total >= MIX_TWO_EACH &&
    second[1] / total >= MIX_TWO_EACH &&
    (first[1] + second[1]) / total >= MIX_ONE
  ) {
    return `mostly ${MIX_NAME[first[0]]} and ${MIX_NAME[second[0]]}`;
  }
  return "a mix of types";
}

/**
 * The map at the market, capped at the budget. Built on regionMapHref (a camera where the
 * market can be placed, else ?city=) so it opens the same view as every other "this market
 * on the map" link; ?city= alone misses grouped markets such as Ottawa.
 */
export function budgetMapHref(region: string, maxPrice: number): string {
  return `${regionMapHref(region)}&maxPrice=${Math.round(maxPrice)}`;
}

/** The max price for one market, or null when the budget buys nothing (no_cash/no_income). */
export function marketMaxPrice(budget: Budget, region: string, ratePct: number): number | null {
  const s = budgetSummary(budget, { ratePct, toronto: isTorontoArea(region) });
  return s.kind === "price" ? s.maxPrice : null;
}

const FOR_SALE = "TransactionType:=`For Sale`";

function scopeOf(region: string): string {
  return [areaFilter({ kind: "region", name: region }), FOR_SALE, homesOnlyClause([])].filter(Boolean).join(" && ");
}

/** Counts for one market. Two count-only searches (per_page 0). Throws on a search error. */
export async function fetchBudgetMarket(region: string, maxPrice: number): Promise<BudgetMarketFit> {
  const scope = scopeOf(region);
  const [all, fit] = await Promise.all([
    searchListings({ query: "*", rawFilterBy: scope, countOnly: true }),
    searchListings({
      query: "*",
      rawFilterBy: `${scope} && ListPrice:<=${Math.round(maxPrice)}`,
      countOnly: true,
      facetBy: "PropertySubType",
      maxFacetValues: 40,
    }),
  ]);
  return {
    region,
    maxPrice,
    total: all.totalFound,
    fits: fit.totalFound,
    mix: fit.totalFound > 0 ? typeMix(fit.facetDistribution?.PropertySubType) : null,
  };
}
