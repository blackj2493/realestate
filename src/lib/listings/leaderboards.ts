/**
 * Listing leaderboards — /property/{prov}/{city}/longest-on-market and /biggest-price-cuts.
 *
 * WHY (2026-12-06): the owner's Reddit plan posts one finding per city ("one Mississauga
 * house has been for sale 715 days across relists") and links here for the homes, with
 * addresses. The brokerage cleared advertising other brokerages' active listings; sold data
 * stays out (TRREB VOW rule). True DOM is public on these pages by owner decision — it is the
 * hook; every other gated metric stays gated.
 *
 * One module so the page, the city hub's links and the sitemap count the same homes.
 */
import type { ListingDocument } from "@/lib/typesense/client";
import { HOMES_ONLY_FILTER } from "@/lib/listings/priceBands";

export const LEADERBOARDS = [
  {
    slug: "longest-on-market",
    label: "Longest on market",
    // TrueDom is frozen at index time; the page ranks by marketDays (listingCardData.ts), so a
    // home with TrueDom 0 but an old listing still counts.
    metricFilter: "(TrueDom:>0 || EntryTimestamp:>0)",
    sortBy: "TrueDom",
  },
  {
    slug: "biggest-price-cuts",
    label: "Biggest price cuts",
    // The index stores 0 for a cut over 25% of the first ask (plausibleCuts.indexCut), so a
    // data error can't top the board.
    metricFilter: "TotalPriceDrop:>0",
    sortBy: "TotalPriceDrop",
  },
] as const;
export type Leaderboard = (typeof LEADERBOARDS)[number];
export type LeaderboardSlug = Leaderboard["slug"];

export function leaderboardBySlug(slug: string): Leaderboard | null {
  return LEADERBOARDS.find((b) => b.slug === slug) ?? null;
}

export const leaderboardPath = (citySlug: string, board: Leaderboard, prov = "on") => `/property/${prov}/${citySlug}/${board.slug}`;

/** The Typesense filter for a board, appended to the city's active For-Sale filter. */
export function leaderboardFilter(board: Leaderboard): string {
  return `${HOMES_ONLY_FILTER} && ${board.metricFilter}`;
}

/** The first asking price and the cut as a share of it. Null when the home has no cut. */
export function priceCut(doc: Pick<ListingDocument, "ListPrice" | "TotalPriceDrop">): { firstAsk: number; drop: number; pct: number } | null {
  const drop = doc.TotalPriceDrop ?? 0;
  if (drop <= 0 || !doc.ListPrice) return null;
  const firstAsk = doc.ListPrice + drop;
  return { firstAsk, drop, pct: (drop / firstAsk) * 100 };
}
