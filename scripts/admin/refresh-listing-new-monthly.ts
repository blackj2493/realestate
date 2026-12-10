/**
 * Rebuild listing_new_monthly (migration 183): new residential sale listings per city ×
 * community × month, the denominator of the dashboard's market temperature. ~60s: it scans
 * `listings` once, which is the whole point (the chart then reads a few thousand rows).
 *
 * Raw pg via DATABASE_URL (Session pooler): a 60s statement is longer than PostgREST allows.
 *
 * Usage:
 *   npx tsx scripts/admin/refresh-listing-new-monthly.ts           # dry run: current rows
 *   npx tsx scripts/admin/refresh-listing-new-monthly.ts --apply   # nightly (daily-sync)
 */
import "dotenv/config";
import { Client } from "pg";
import { LISTINGS_COMPLETE_FROM } from "@/lib/dashboard/marketTemperature";

const APPLY = process.argv.includes("--apply");

// A full rebuild has ~16k rows (2026-12). Far fewer means listings came back empty or the
// filter broke — fail loudly so the step goes red instead of serving a hollow chart.
const MIN_ROWS = 2_000;

async function main(): Promise<void> {
  const cs = (process.env.DATABASE_URL || "").trim();
  if (!cs) throw new Error("DATABASE_URL (Session pooler) is required");
  const c = new Client({ connectionString: cs, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!APPLY) {
      const { rows } = await c.query<{ n: string; latest: string | null }>(
        "SELECT count(*) AS n, max(computed_at)::text AS latest FROM listing_new_monthly"
      );
      console.log(`[new-monthly] dry run: ${rows[0].n} rows, built ${rows[0].latest ?? "never"}. Pass --apply to rebuild.`);
      return;
    }
    const t = Date.now();
    const { rows } = await c.query<{ n: number }>("SELECT refresh_listing_new_monthly($1::date) AS n", [LISTINGS_COMPLETE_FROM]);
    const n = Number(rows[0]?.n ?? 0);
    console.log(`[new-monthly] ${n} rows (${Date.now() - t} ms)`);
    if (n < MIN_ROWS) throw new Error(`only ${n} rows — check listings`);
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error("[new-monthly] failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
