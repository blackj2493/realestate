/**
 * Build data/affordability.json — how many homes sold at or under each price step per city,
 * all homes and by home type, over the last 12 full months. The affordability pages
 * (/data/how-much-house-can-i-afford) turn a buyer's maximum price into "N of the M homes that
 * sold in {city} last year were at or under your price".
 *
 *   npx tsx scripts/data/buildAffordability.ts          # print the results
 *   npx tsx scripts/data/buildAffordability.ts --write  # also write the JSON
 *
 * Read-only (one READ ONLY transaction over raw_vow_sold). Run monthly by refresh-sold-prices.yml,
 * with the same filters as buildSoldPrices.ts: sold records of $150K–$8M, by the date the deal
 * was signed. Counts only: no address, no single sale.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { Client } from "pg";
import { STUDY_CITIES, studyCityFilter } from "@/lib/data/studyCities";
import { TYPE_GROUPS, typeGroupOf, type TypeGroup } from "@/lib/data/priceChangeModel";
import { PRICE_EDGES, type AffordCity, type AffordabilityFile } from "@/lib/data/affordabilityModel";

const OUT = "data/affordability.json";
const WRITE = process.argv.includes("--write");
/** A home type is published with this many sales. */
const MIN_GROUP = 30;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addMonths = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
};

function cumulative(prices: number[]): number[] {
  const s = [...prices].sort((a, b) => a - b);
  let j = 0;
  return PRICE_EDGES.map((edge) => {
    while (j < s.length && s[j] <= edge) j++;
    return j;
  });
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) / 1000) * 1000;
}

async function main() {
  const url = process.env.DATABASE_URL || process.env.DIRECT_DB_URL;
  if (!url) throw new Error("DATABASE_URL (Session pooler) is required.");
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const now = new Date();
  const to = ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const from = addMonths(to, -12);
  const out: AffordCity[] = [];
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '170s'");
    for (const { city, slug } of STUDY_CITIES) {
      const f = studyCityFilter(city, 3);
      const res = await client.query(
        `select property_sub_type t, close_price::float8 price
           from raw_vow_sold
          where transaction_type = 'For Sale' and close_price between 150000 and 8000000
            and purchase_contract_date >= $1 and purchase_contract_date < $2
            and property_sub_type in ('Detached','Semi-Detached','Att/Row/Townhouse','Link','Condo Apartment','Condo Townhouse')
            and ${f.sql}`,
        [from, to, ...f.params],
      );
      const sales: { type: TypeGroup; price: number }[] = [];
      for (const r of res.rows) {
        const type = typeGroupOf(String(r.t));
        if (type) sales.push({ type, price: Number(r.price) });
      }
      if (!sales.length) continue;
      const byType = Object.fromEntries(
        TYPE_GROUPS.map((t) => {
          const p = sales.filter((s) => s.type === t).map((s) => s.price);
          return [t, p.length >= MIN_GROUP ? { sales: p.length, median: median(p), cum: cumulative(p) } : null];
        }),
      ) as AffordCity["byType"];
      const row: AffordCity = { city, slug, sales: sales.length, cum: cumulative(sales.map((s) => s.price)), byType };
      out.push(row);
      const at = (edge: number) => row.cum[PRICE_EDGES.indexOf(edge)];
      console.log(
        `${city.padEnd(15)} n=${String(row.sales).padStart(6)} <=$500K ${String(at(500_000)).padStart(5)} <=$800K ${String(at(800_000)).padStart(5)} <=$1M ${String(at(1_000_000)).padStart(5)} | ` +
          TYPE_GROUPS.map((t) => `${t}:${byType[t]?.median ?? "-"}`).join(" "),
      );
    }
    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }
  const file: AffordabilityFile = { generatedAt: new Date().toISOString(), from, to, edges: PRICE_EDGES, cities: out };
  if (WRITE) {
    writeFileSync(OUT, JSON.stringify(file) + "\n");
    console.log(`wrote ${OUT}`);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
