/**
 * Server read of one market's temperature (migration 183), cached 12h per region and start
 * month. Shared by /api/market/temperature and the dashboard's My home section.
 * Rules live in marketTemperature.ts.
 */

import { unstable_cache } from "next/cache";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { buildTemperature, type MarketTemperature } from "./marketTemperature";

async function load(region: string, from: string): Promise<MarketTemperature> {
  const sb = getServiceRoleClient();
  const { data, error } = await sb.rpc("region_market_temperature", { p_region: region, p_from: from });
  // Throw, so unstable_cache never stores a failure.
  if (error) throw new Error(error.message);
  return buildTemperature(data);
}

// Keyed on the region AND the start month, so the cache turns over when a month completes.
export const cachedTemperature = (region: string, from: string) =>
  unstable_cache(() => load(region, from), ["market-temperature", "v1", region.toLowerCase(), from], {
    revalidate: 43_200,
  })();
