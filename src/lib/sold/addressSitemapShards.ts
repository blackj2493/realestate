/**
 * Shape of the sharded /address sitemap — shared by the route that RENDERS the shards
 * and by robots.ts, which has to name every one of them.
 *
 * These two must never disagree. A shard robots.txt names but the route doesn't render
 * is a 404 in Search Console; one the route renders but robots.txt omits is invisible.
 * Hence one module, two importers.
 */

/** URLs per shard. The sitemap protocol caps a single file at 50,000. */
export const SHARD_URLS = 20_000;

/**
 * Fixed shard count → 100,000 URLs of capacity.
 *
 * NARROWED 2026-12-14 from 7 shards / 12 months to 5 shards / 6 months. Search Console
 * (2026-12-13) showed only ~13% of the 12-month tranche indexed. Google had crawled most
 * of it and declined to index it, so declaring more of the same spends crawl budget on
 * pages that do not index. Recent sales are the pages most likely to index (fresher, more
 * searched), so the sitemap now declares only those and the crawl goes to them.
 *
 * Nothing is taken down. A sale that falls out of the window keeps its page, its links and
 * any index entry it already has: no noindex is added, and the page does not read the
 * window at all. Only DISCOVERY through this sitemap is narrowed.
 *
 * Sized against the measured population (2026-12-14, same filters as getSoldSitemapShard):
 * 69,864 sales inside the 6-month window. The window rolls with the season, and the
 * busiest 6 months on record (Apr–Sep 2026) held 76,352, so 4 shards (80,000) would run
 * within 5% of the cap at the spring peak. 5 shards leaves ~30% headroom over that peak.
 *
 * The cap is a CRAWL-BUDGET choice, not a technical limit. Widen it again only once
 * Search Console shows this tranche indexing.
 */
export const ADDRESS_SITEMAP_SHARDS = 5;

/** Months of sold history the sitemap declares. See ADDRESS_SITEMAP_SHARDS. */
export const ADDRESS_SITEMAP_WINDOW_MONTHS = 6;

/**
 * Start of the sitemap window as a YYYY-MM-DD date string.
 *
 * purchase_contract_date is a `date` column, so this compares date-to-date and never
 * drags a timezone into the boundary.
 */
export function addressSitemapWindowStart(now: Date = new Date()): string {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - ADDRESS_SITEMAP_WINDOW_MONTHS);
  return d.toISOString().slice(0, 10);
}
