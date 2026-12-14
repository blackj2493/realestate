import { getServiceRoleClient } from "@/lib/supabase/client";
import { LISTING_ACTIVE_STATUSES } from "@/lib/listings/listingSitemapShards";

/**
 * Live count of the rows the listing sitemap declares — the SAME filter as shardRows in
 * app/listings/sitemap.ts (standard_status IN LISTING_ACTIVE_STATUSES AND is_orphaned =
 * false), so it is served by migration 148's partial index.
 *
 * Returns null on any failure. The caller (robots.ts) treats null as "name every shard",
 * never as zero: zero would hide every listing shard from Google.
 */
export async function countListingSitemapRows(): Promise<number | null> {
  try {
    const { count, error } = await getServiceRoleClient()
      .from("listings")
      .select("listing_key", { count: "exact", head: true })
      .in("standard_status", LISTING_ACTIVE_STATUSES as unknown as string[])
      .eq("is_orphaned", false);
    if (error) {
      console.error(`[robots] listing sitemap count failed: ${error.message}`);
      return null;
    }
    return typeof count === "number" ? count : null;
  } catch (err) {
    console.error("[robots] listing sitemap count threw:", err);
    return null;
  }
}
