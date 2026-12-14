/**
 * Refresh address_peer_facts (migration 186) — the sold-market facts per peer group that
 * the /address pages show (src/lib/address/peerFacts.ts).
 *
 * One RPC: refresh_address_peer_facts() rebuilds the whole table in one transaction
 * (~2s read side on 2026-12-14, ~11,000 rows) and carries its own 180s statement_timeout.
 * The client abort is raised to match through SUPABASE_FETCH_TIMEOUT_MS in daily-sync.yml.
 *
 * Usage:
 *   npx tsx scripts/admin/refresh-address-peer-facts.ts            # dry-run: row count only
 *   npx tsx scripts/admin/refresh-address-peer-facts.ts --apply    # rebuild the table
 */
import "dotenv/config";
import { getServiceRoleClient } from "@/lib/supabase/client";

const APPLY = process.argv.includes("--apply");

async function main(): Promise<void> {
  const sb = getServiceRoleClient();
  if (!APPLY) {
    const { count, error } = await sb.from("address_peer_facts").select("scope", { count: "exact", head: true });
    if (error) throw new Error(error.message);
    console.log(`[address-peer-facts] dry run: ${count ?? 0} rows now. Pass --apply to rebuild.`);
    return;
  }
  const t = Date.now();
  const { data, error } = await sb.rpc("refresh_address_peer_facts");
  if (error) throw new Error(error.message);
  console.log(`[address-peer-facts] rebuilt ${data} rows in ${Date.now() - t} ms`);
  // A rebuild that yields almost nothing means raw_vow_sold went empty or stale. Fail the
  // step loudly (it is continue-on-error) rather than serving no facts silently.
  if (typeof data === "number" && data < 2000) throw new Error(`only ${data} rows — check raw_vow_sold`);
}

main().catch((e) => {
  console.error("[address-peer-facts] failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
