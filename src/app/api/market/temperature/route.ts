import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { buildTemperature, temperatureFrom, type MarketTemperature } from "@/lib/dashboard/marketTemperature";

export const dynamic = "force-dynamic"; // caching handled by unstable_cache per region

/**
 * GET /api/market/temperature?regions=Toronto,Brampton
 *
 * Sales ÷ new listings by 3-month window for each dashboard market (migration 183, rules in
 * lib/dashboard/marketTemperature.ts). Sales are VOW sold data, so the same soft gate as
 * /api/market/region-stats: non-consumers get `locked: true` and no series.
 *
 * One region failing does not fail the others: it comes back with `error: true`.
 */

const MAX_REGIONS = 12;

async function load(region: string, from: string): Promise<MarketTemperature> {
  const sb = getServiceRoleClient();
  const { data, error } = await sb.rpc("region_market_temperature", { p_region: region, p_from: from });
  // Throw, so unstable_cache never stores a failure.
  if (error) throw new Error(error.message);
  return buildTemperature(data);
}

// Keyed on the region AND the start month, so the cache turns over when a month completes.
const cached = (region: string, from: string) =>
  unstable_cache(() => load(region, from), ["market-temperature", "v1", region.toLowerCase(), from], {
    revalidate: 43_200,
  })();

export async function GET(req: NextRequest) {
  const raw = new URL(req.url).searchParams.get("regions") ?? "";
  const regions = [...new Set(raw.split(",").map((r) => r.trim()).filter((r) => r.length > 0 && r.length <= 100))];
  if (regions.length > MAX_REGIONS) {
    return NextResponse.json({ error: `At most ${MAX_REGIONS} regions` }, { status: 400 });
  }
  if (regions.length === 0) return NextResponse.json({ markets: [] });

  const { isConsumer } = await getConsumer();
  if (!isConsumer) {
    return NextResponse.json({ markets: regions.map((region) => ({ region, locked: true })) });
  }

  const from = temperatureFrom(Date.now());
  const markets = await Promise.all(
    regions.map(async (region) => {
      try {
        return { region, temperature: await cached(region, from) };
      } catch (e) {
        console.error("[market/temperature]", region, (e as Error)?.message ?? e);
        return { region, error: true };
      }
    })
  );
  return NextResponse.json({ markets }, { headers: { "Cache-Control": "private, no-store" } });
}
