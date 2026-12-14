import { describe, it, expect } from "vitest";
import {
  LISTING_ACTIVE_STATUSES,
  LISTING_SHARD_URLS,
  LISTING_SITEMAP_CAPACITY,
  LISTING_SITEMAP_SHARDS,
  LISTING_SHARD_DECLARE_MARGIN,
  listingShardsToDeclare,
} from "./listingSitemapShards";

/** Measured against production 2026-09-24:
 *  standard_status IN LISTING_ACTIVE_STATUSES AND is_orphaned = false. */
const ELIGIBLE_AT_LAST_MEASURE = 104_889;

describe("listing sitemap shard geometry", () => {
  it("keeps every file under the sitemap protocol's 50,000-URL limit", () => {
    // At the cap Google rejects the ENTIRE file, not the overflow.
    expect(LISTING_SHARD_URLS).toBeLessThanOrEqual(50_000);
  });

  it("has capacity for the measured population, with headroom", () => {
    // Sized for 18,773 originally — a prefix count off an already-truncated sitemap. The
    // real population is 5.6x that, so 44,889 listings had no file to live in, silently:
    // a shard past the end of the data looks exactly like a shard whose query failed.
    expect(LISTING_SITEMAP_CAPACITY).toBeGreaterThan(ELIGIBLE_AT_LAST_MEASURE);
    // Active inventory swings seasonally and running out is invisible, so require real
    // margin rather than a count that only just fits today.
    expect(LISTING_SITEMAP_CAPACITY).toBeGreaterThan(ELIGIBLE_AT_LAST_MEASURE * 1.25);
  });

  it("pins the statuses the partial index (migration 148) was built for", () => {
    // The index predicate spells these out. Widen this list without widening the index
    // and the planner silently stops using it — which presents as the exact outage it
    // was created to fix: shards timing out and serving an empty <urlset>.
    expect([...LISTING_ACTIVE_STATUSES]).toEqual(["new", "price change", "extension"]);
  });

  it("derives capacity from the two constants rather than restating it", () => {
    expect(LISTING_SITEMAP_CAPACITY).toBe(LISTING_SHARD_URLS * LISTING_SITEMAP_SHARDS);
  });
});

describe("listingShardsToDeclare", () => {
  it("names every shard when the count is unknown", () => {
    expect(listingShardsToDeclare(null)).toBe(LISTING_SITEMAP_SHARDS);
    expect(listingShardsToDeclare(Number.NaN)).toBe(LISTING_SITEMAP_SHARDS);
    expect(listingShardsToDeclare(-1)).toBe(LISTING_SITEMAP_SHARDS);
  });

  it("names the shards the data reaches (86,287 on 2026-12-13 -> 0-4)", () => {
    expect(listingShardsToDeclare(86_287)).toBe(5);
  });

  it("names the next shard early when the count is within the margin of a boundary", () => {
    expect(listingShardsToDeclare(LISTING_SHARD_URLS * 4 - LISTING_SHARD_DECLARE_MARGIN + 1)).toBe(5);
    expect(listingShardsToDeclare(LISTING_SHARD_URLS * 4 - LISTING_SHARD_DECLARE_MARGIN - 1)).toBe(4);
  });

  it("always names at least one shard and never more than the route renders", () => {
    expect(listingShardsToDeclare(0)).toBe(1);
    expect(listingShardsToDeclare(10_000_000)).toBe(LISTING_SITEMAP_SHARDS);
  });
});
