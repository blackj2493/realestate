import { NextRequest, NextResponse } from "next/server";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { temperatureFrom } from "@/lib/dashboard/marketTemperature";
import { cachedTemperature } from "@/lib/dashboard/marketTemperatureServer";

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
        return { region, temperature: await cachedTemperature(region, from) };
      } catch (e) {
        console.error("[market/temperature]", region, (e as Error)?.message ?? e);
        return { region, error: true };
      }
    })
  );
  return NextResponse.json({ markets }, { headers: { "Cache-Control": "private, no-store" } });
}
