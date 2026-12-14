/**
 * Shape of the sharded listing sitemap — shared by the route that RENDERS the shards and
 * by robots.ts, which has to name every one of them.
 *
 * These two must never disagree. A shard robots.txt names but the route doesn't render is
 * a 404 in Search Console; one the route renders but robots.txt omits is invisible. Hence
 * one module, two importers — the same arrangement as addressSitemapShards.ts, for the
 * same reason.
 */

/** URLs per shard. The sitemap protocol caps a single file at 50,000. */
export const LISTING_SHARD_URLS = 20_000;

/**
 * Fixed shard count → 160,000 URLs of capacity against 104,889 eligible listings
 * (measured 2026-09-24: standard_status IN LISTING_ACTIVE_STATUSES AND is_orphaned=false).
 *
 * THE 18,773 THIS WAS SIZED FOR WAS WRONG. That figure came from counting `/properties`
 * URLs in the old root sitemap, which was itself capped at MAX_URLS = 45,000 and, after
 * #491, emitted listings under their DESCRIPTIVE canonical (/property/on/{city}/…-{KEY}) —
 * so the count that looked like "listings" was a prefix match that had already been
 * truncated. The real on-market population is 5.6x that. At 3 shards, 44,889 listings had
 * no file to live in even once the query was fixed — silently, because a shard past the
 * end of the data is indistinguishable from a shard the query failed on.
 *
 * Sized with headroom on purpose: active inventory swings seasonally, and running out is
 * invisible. Re-measure before trimming it.
 *
 * WHY THESE MOVED OUT OF /sitemap.xml. That file had reached 47,646 of the protocol's
 * 50,000-URL cap. At the cap Google rejects the ENTIRE file — not the overflow — so every
 * URL in it stops being discovered at once, while the build stays green and nothing in the
 * app reports a thing. Listings are the part that grows with market activity, so they are
 * the part that had to leave.
 *
 * A FIXED count, not one derived from a live COUNT: robots.txt has to name these files,
 * and a count that moves between the two renders leaves either a declared-but-missing
 * shard or an unannounced one. A shard past the end of the data renders as a valid empty
 * sitemap, which costs nothing.
 */
export const LISTING_SITEMAP_SHARDS = 8;

/** Total listing URLs the sitemap can declare. Raising it means raising the shard count. */
export const LISTING_SITEMAP_CAPACITY = LISTING_SHARD_URLS * LISTING_SITEMAP_SHARDS;

/**
 * TRREB `standard_status` values that mean the listing is still on the market.
 *
 * WHY THE SITEMAP FILTERS ON THIS. `listings` is not active-only: Query B upserts Closed
 * payloads into the same table, so of 327,723 rows (2026-09-15) only 196,424 carry an
 * on-market status and 130,917 are sold or leased. The listing page sets robots:noindex
 * for every non-active listing, so declaring those URLs asks Google to spend crawl budget
 * fetching pages it is then told to discard — on a site where /data went two months
 * without being crawled at all, that budget is the scarce thing.
 *
 * Values are lowercase as the feed writes them. Anything not listed here — "sold",
 * "leased", "sold conditional", "sold conditional escape" — is excluded.
 */
export const LISTING_ACTIVE_STATUSES = ["new", "price change", "extension"] as const;

/**
 * Margin added to the live count before robots.txt decides how many shards to name.
 *
 * robots.txt is re-rendered hourly, the shards on request. Listings that arrive in
 * between land at the END of the keyset only by chance, but a count sitting right on a
 * 20,000 boundary would otherwise leave the next shard unnamed for up to an hour while it
 * already holds URLs. Naming one shard early costs one empty file; naming it late costs
 * those listings their discovery.
 */
export const LISTING_SHARD_DECLARE_MARGIN = 1_000;

/**
 * How many listing shards robots.txt should NAME, given the live eligible count.
 *
 * WHY NOT ALWAYS LISTING_SITEMAP_SHARDS. The route keeps rendering all eight — capacity is
 * sized for the seasonal peak (104,889 in Sept 2026) and must not shrink in winter. But an
 * empty <urlset> that robots.txt names is a file Google fetches and reports as "Missing
 * XML tag" (2026-12-13: shards 5-7 empty at 86,287 listings). So robots.txt names only
 * the shards the data reaches, and the route still serves the rest as valid empty files:
 * a named shard is never a 404, and a shard that fills up gets named within the hour.
 *
 * A null count (the query failed) names every shard — the pre-2026-12-14 behaviour. An
 * unnamed shard that holds listings is the silent failure; an extra empty one is not.
 */
export function listingShardsToDeclare(eligible: number | null): number {
  if (eligible === null || !Number.isFinite(eligible) || eligible < 0) return LISTING_SITEMAP_SHARDS;
  const needed = Math.ceil((eligible + LISTING_SHARD_DECLARE_MARGIN) / LISTING_SHARD_URLS);
  return Math.min(LISTING_SITEMAP_SHARDS, Math.max(1, needed));
}
