/**
 * "Homes like this one" — sold-market facts for the peer group of an /address page.
 *
 * Reads the nightly address_peer_facts precompute (migration 186): one small indexed table,
 * no aggregate over raw_vow_sold at request time. Groups, most alike first:
 *   1. same community + same property type + same bedrooms above grade
 *   2. same community + same property type
 *   3. same postal FSA + same property type
 * A group under MIN_PEER_N sales is skipped (the table never stores one; the model checks
 * again), and no figure is ever built from one.
 *
 * TWO TIERS — the line the page already draws (page.tsx, soldByKey.ts PUBLIC_FIELDS):
 *  - ANONYMOUS (and Googlebot): this home's type and bedrooms are VOW Listing Information,
 *    redacted on the anon teaser. Picking "homes like this one" would publish them through
 *    the group label, so the anon tier gets the COMMUNITY table by property type instead —
 *    every type row, none marked as this home's. Dollar figures follow the floors the
 *    public /data pages use: a median price needs PUBLIC_PRICE_MIN_N sales
 *    (scripts/data/buildSoldPrices.ts MIN_GROUP), a median tax or fee PUBLIC_COST_MIN_N
 *    (buildPropertyTax.ts / buildCondoPrices.ts MIN_GROUP). Counts, shares and days need
 *    MIN_PEER_N, the repo's public-safety floor (MIN_SAMPLE_N).
 *  - SIGNED-IN CONSUMER: the real peer group (type + beds read by key, VOW, consumer-only),
 *    every figure at MIN_PEER_N.
 *
 * Aggregates only: counts, shares and medians. No address, key or single sale is read here.
 * Pure model + two loaders. Deterministic (no LLM, §4).
 */
import { getServiceRoleClient } from "@/lib/supabase/client";
import { ttlMemo } from "@/lib/cache/memo";
import { parseAddress } from "@/lib/watchlist/disposition";

/** Public-safety floor for a published aggregate (MIN_SAMPLE_N across the repo). */
export const MIN_PEER_N = 5;
/** Anonymous: a median sale price, and its change, needs this many sales in each window. */
export const PUBLIC_PRICE_MIN_N = 15;
/** Anonymous: a median property tax or condo fee needs this many. */
export const PUBLIC_COST_MIN_N = 25;
/** Most type rows in the anonymous community table. */
export const MAX_PUBLIC_ROWS = 8;

export interface PeerFactsRow {
  scope: "community" | "fsa";
  city: string;
  area: string;
  sub_type: string;
  /** Bedrooms above grade (5 = 5+); -1 = all bedrooms. */
  beds: number;
  /** Exclusive end of the 12-month window: the 1st of the month after it (YYYY-MM-DD). */
  window_end: string;
  sales: number;
  median_price: number | null;
  prev_sales: number;
  prev_median_price: number | null;
  ratio_n: number;
  median_ratio: number | null;
  over_ask_share: number | null;
  dom_n: number;
  median_dom: number | null;
  tax_n: number;
  median_tax: number | null;
  prev_tax_n: number;
  prev_median_tax: number | null;
  fee_n: number;
  median_fee: number | null;
  prev_fee_n: number;
  prev_median_fee: number | null;
  computed_at: string;
}

export type PeerLevel = "community_type_beds" | "community_type" | "fsa_type";

export interface PeerKey {
  city: string;
  cityRegion: string;
  fsa: string | null;
  subType: string;
  /** Bedrooms above grade, capped at 5; null when the record has none. */
  beds: number | null;
}

export interface PeerGroup {
  level: PeerLevel;
  row: PeerFactsRow;
}

export type Tier = "public" | "consumer";

export interface PeerFigure {
  id: "price" | "sales" | "ratio" | "over_ask" | "dom" | "tax" | "fee";
  label: string;
  value: string;
  /** Second line: the sample and, when there is one, the change against the prior window. */
  sub: string;
  /** schema.org PropertyValue for the Dataset JSON-LD (public tier only). */
  measure: { name: string; value: number; unitText: string };
}

// ── Formatting ──────────────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const count = (v: unknown): number => num(v) ?? 0;

/** "12 months to Nov 2026" for window_end 2026-12-01 (exclusive); yearsBack shifts it. */
export function windowLabel(windowEnd: string, yearsBack = 0): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(windowEnd ?? "");
  if (!m) return null;
  let y = Number(m[1]) - yearsBack;
  let mo = Number(m[2]) - 1; // the last month IN the window (1-based), before the exclusive end
  if (mo === 0) {
    mo = 12;
    y -= 1;
  }
  return `12 months to ${MONTHS[mo - 1]} ${y}`;
}

/** Signed percent change, one decimal: "up 3.4%" / "down 1.2%" / "no change". */
function changeWords(cur: number, prev: number): string {
  const pct = ((cur - prev) / prev) * 100;
  const r = Math.round(pct * 10) / 10;
  if (r === 0) return "no change";
  return `${r > 0 ? "up" : "down"} ${Math.abs(r).toFixed(1)}%`;
}

/** Feed property type → plural noun for prose ("Att/Row/Townhouse" → "freehold townhouses"). */
export function typeNoun(subType: string): string {
  switch (subType.trim()) {
    case "Detached":
      return "detached houses";
    case "Semi-Detached":
      return "semi-detached houses";
    case "Att/Row/Townhouse":
      return "freehold townhouses";
    case "Link":
      return "link houses";
    case "Condo Apartment":
      return "condo apartments";
    case "Condo Townhouse":
      return "condo townhouses";
    case "Duplex":
      return "duplexes";
    case "Triplex":
      return "triplexes";
    case "Fourplex":
      return "fourplexes";
    case "Multiplex":
      return "multiplexes";
    default:
      return `${subType.trim()} homes`;
  }
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const bedsWord = (beds: number) => (beds >= 5 ? "5+ bedroom" : beds === 0 ? "studio" : `${beds}-bedroom`);

/** What the group is, in words: "3-bedroom detached houses in Patterson". */
export function groupLabel(level: PeerLevel, row: Pick<PeerFactsRow, "area" | "sub_type" | "beds">): string {
  const noun = typeNoun(row.sub_type);
  if (level === "community_type_beds" && row.beds >= 0) return `${bedsWord(row.beds)} ${noun} in ${row.area}`;
  if (level === "fsa_type") return `${noun} in postal area ${row.area}`;
  return `${noun} in ${row.area}`;
}

/** Why a fallback group was used — said on the page, so the reader knows the comparison. */
export function levelNote(level: PeerLevel): string | null {
  if (level === "community_type") return "Fewer than 5 homes with the same bedroom count sold here, so this group counts every bedroom count.";
  if (level === "fsa_type") return "Fewer than 5 homes of this type sold in the community, so this group is the wider postal area.";
  return null;
}

// ── Model ───────────────────────────────────────────────────────────────────────────────

/** First letter-digit-letter of a Canadian postal code, from the address or the column. */
export function fsaOf(address: string | null | undefined, postal: string | null | undefined): string | null {
  const p = (parseAddress(address ?? "").postal || postal || "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]\d[A-Z]/.test(p) ? p.slice(0, 3) : null;
}

/**
 * The most alike group with at least MIN_PEER_N sales, or null. `community` is every row
 * for the key's community (the loader's read); `fsa` the FSA row for the key's type.
 */
export function pickPeerGroup(key: PeerKey, community: PeerFactsRow[], fsa: PeerFactsRow | null): PeerGroup | null {
  const sub = key.subType.trim();
  const ok = (r: PeerFactsRow | null | undefined): r is PeerFactsRow => !!r && count(r.sales) >= MIN_PEER_N;
  const mine = community.filter((r) => r.scope === "community" && r.sub_type.trim() === sub);
  if (key.beds != null) {
    const b = Math.min(Math.max(Math.round(key.beds), 0), 5);
    const r1 = mine.find((r) => Number(r.beds) === b);
    if (ok(r1)) return { level: "community_type_beds", row: r1 };
  }
  const r2 = mine.find((r) => Number(r.beds) === -1);
  if (ok(r2)) return { level: "community_type", row: r2 };
  if (ok(fsa) && fsa.scope === "fsa" && fsa.sub_type.trim() === sub) return { level: "fsa_type", row: fsa };
  return null;
}

/**
 * The figures a tier may see for one group row. Every figure needs its own sample at the
 * tier's floor; a change against the prior window needs that floor in BOTH windows.
 * Returns [] when the group itself is under MIN_PEER_N.
 */
export function peerFigures(row: PeerFactsRow, tier: Tier): PeerFigure[] {
  const sales = count(row.sales);
  if (sales < MIN_PEER_N) return [];
  const priceMin = tier === "public" ? PUBLIC_PRICE_MIN_N : MIN_PEER_N;
  const costMin = tier === "public" ? PUBLIC_COST_MIN_N : MIN_PEER_N;
  const label = windowLabel(row.window_end) ?? "last 12 months";
  const prevLabel = windowLabel(row.window_end, 1);
  const out: PeerFigure[] = [];

  const price = num(row.median_price);
  const prevPrice = num(row.prev_median_price);
  const prevSales = count(row.prev_sales);
  if (price != null && price > 0 && sales >= priceMin) {
    const chg = prevPrice != null && prevPrice > 0 && prevSales >= priceMin ? `${changeWords(price, prevPrice)} on the ${prevLabel}` : null;
    out.push({
      id: "price",
      label: "Median sale price",
      value: usd(price),
      sub: [`${sales.toLocaleString("en-CA")} sales, ${label}`, chg].filter(Boolean).join("; "),
      measure: { name: `Median sale price, ${label}`, value: price, unitText: "CAD" },
    });
  } else {
    out.push({
      id: "sales",
      label: "Homes sold",
      value: sales.toLocaleString("en-CA"),
      sub: prevSales >= MIN_PEER_N ? `${label}; ${prevSales.toLocaleString("en-CA")} in the ${prevLabel}` : label,
      measure: { name: `Homes sold, ${label}`, value: sales, unitText: "sales" },
    });
  }

  const ratioN = count(row.ratio_n);
  const ratio = num(row.median_ratio);
  if (ratio != null && ratioN >= MIN_PEER_N) {
    const pct = Math.round(ratio * 1000) / 10;
    out.push({
      id: "ratio",
      label: "Sale vs first asking price",
      value: `${pct.toFixed(1)}%`,
      sub: `median, ${ratioN.toLocaleString("en-CA")} sales, ${label}`,
      measure: { name: `Median sale price as a percent of the first asking price, ${label}`, value: pct, unitText: "percent" },
    });
  }
  const over = num(row.over_ask_share);
  if (over != null && ratioN >= MIN_PEER_N) {
    const pct = Math.round(over * 100);
    out.push({
      id: "over_ask",
      label: "Sold over first asking",
      value: `${pct}%`,
      sub: `of ${ratioN.toLocaleString("en-CA")} sales, ${label}`,
      measure: { name: `Share sold above the first asking price, ${label}`, value: pct, unitText: "percent" },
    });
  }
  const domN = count(row.dom_n);
  const dom = num(row.median_dom);
  if (dom != null && domN >= MIN_PEER_N) {
    out.push({
      id: "dom",
      label: "Median days on market",
      value: `${Math.round(dom)} days`,
      sub: `${domN.toLocaleString("en-CA")} sales, ${label}`,
      measure: { name: `Median days on market of sold homes, ${label}`, value: Math.round(dom), unitText: "days" },
    });
  }
  const taxN = count(row.tax_n);
  const tax = num(row.median_tax);
  if (tax != null && tax > 0 && taxN >= costMin) {
    const prevTax = num(row.prev_median_tax);
    const chg = prevTax != null && prevTax > 0 && count(row.prev_tax_n) >= costMin ? `${changeWords(tax, prevTax)} on the ${prevLabel}` : null;
    out.push({
      id: "tax",
      label: "Median annual property tax",
      value: usd(tax),
      sub: [`${taxN.toLocaleString("en-CA")} sales, ${label}`, chg].filter(Boolean).join("; "),
      measure: { name: `Median annual property tax on the listing, ${label}`, value: tax, unitText: "CAD" },
    });
  }
  const feeN = count(row.fee_n);
  const fee = num(row.median_fee);
  if (fee != null && fee > 0 && feeN >= costMin) {
    const prevFee = num(row.prev_median_fee);
    const chg = prevFee != null && prevFee > 0 && count(row.prev_fee_n) >= costMin ? `${changeWords(fee, prevFee)} on the ${prevLabel}` : null;
    out.push({
      id: "fee",
      label: "Median monthly condo fee",
      value: `${usd(fee)}/mo`,
      sub: [`${feeN.toLocaleString("en-CA")} sales, ${label}`, chg].filter(Boolean).join("; "),
      measure: { name: `Median monthly condo fee, ${label}`, value: fee, unitText: "CAD per month" },
    });
  }
  return out;
}

/**
 * The answer-first sentence at the top of the section: who, the number, the window.
 * Uses only figures the tier may see.
 */
export function peerSummary(subject: string, row: PeerFactsRow, tier: Tier): string | null {
  const figs = peerFigures(row, tier);
  if (!figs.length) return null;
  const label = windowLabel(row.window_end) ?? "the last 12 months";
  const price = figs.find((f) => f.id === "price");
  const dom = figs.find((f) => f.id === "dom");
  const sales = count(row.sales).toLocaleString("en-CA");
  if (price) {
    const prevPrice = num(row.prev_median_price);
    const priceMin = tier === "public" ? PUBLIC_PRICE_MIN_N : MIN_PEER_N;
    const chg =
      prevPrice != null && prevPrice > 0 && count(row.prev_sales) >= priceMin
        ? `, ${changeWords(num(row.median_price) ?? 0, prevPrice)} on the year before`
        : "";
    return `${cap(subject)} sold for a median ${price.value} in the ${label} (${sales} sales)${chg}.`;
  }
  return `${sales} ${subject} sold in the ${label}${dom ? `, a median ${dom.value} after listing` : ""}.`;
}

/** Anonymous table: the community's all-bedroom type rows at MIN_PEER_N, largest first. */
export function publicCommunityRows(community: PeerFactsRow[]): PeerFactsRow[] {
  return community
    .filter((r) => r.scope === "community" && Number(r.beds) === -1 && count(r.sales) >= MIN_PEER_N)
    .sort((a, b) => count(b.sales) - count(a.sales) || a.sub_type.localeCompare(b.sub_type))
    .slice(0, MAX_PUBLIC_ROWS);
}

// ── Loaders ─────────────────────────────────────────────────────────────────────────────

const READ_TIMEOUT_MS = 2500;
const COLUMNS =
  "scope, city, area, sub_type, beds, window_end, sales, median_price, prev_sales, prev_median_price, ratio_n, median_ratio, over_ask_share, dom_n, median_dom, tax_n, median_tax, prev_tax_n, prev_median_tax, fee_n, median_fee, prev_fee_n, prev_median_fee, computed_at";

let warnedMissing = false;
/**
 * Before migration 186 is applied the table does not exist. That is "no facts yet", not a
 * failure: answer empty (cached like any answer, so a crawl does not re-ask on every
 * render) and say so once per instance instead of once per page.
 */
function tableMissing(error: { code?: string; message?: string }): boolean {
  const missing = error.code === "42P01" || error.code === "PGRST205" ||
    (/address_peer_facts/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? ""));
  if (missing && !warnedMissing) {
    warnedMissing = true;
    console.warn("[peerFacts] address_peer_facts is missing — apply migration 186; the section stays hidden until then.");
  }
  return missing;
}

async function readCommunity(city: string, cityRegion: string): Promise<PeerFactsRow[] | null> {
  const c = city.trim();
  const r = cityRegion.trim();
  if (!c || !r) return [];
  try {
    const { data, error } = await getServiceRoleClient()
      .from("address_peer_facts")
      .select(COLUMNS)
      .eq("scope", "community")
      .eq("city", c)
      .eq("area", r)
      .limit(200)
      .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
    if (error && tableMissing(error)) return [];
    if (error) throw error;
    return (data as unknown as PeerFactsRow[] | null) ?? [];
  } catch (err) {
    console.error("[peerFacts] community read failed:", err instanceof Error ? err.message : err);
    return null; // not cached (see keep below); the section hides
  }
}

async function readFsa(fsa: string, subType: string): Promise<PeerFactsRow | null> {
  try {
    const { data, error } = await getServiceRoleClient()
      .from("address_peer_facts")
      .select(COLUMNS)
      .eq("scope", "fsa")
      .eq("city", "")
      .eq("area", fsa)
      .eq("sub_type", subType.trim())
      .eq("beds", -1)
      .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS))
      .maybeSingle();
    if (error && tableMissing(error)) return null;
    if (error) throw error;
    return (data as unknown as PeerFactsRow | null) ?? null;
  } catch (err) {
    console.error("[peerFacts] fsa read failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

// The rows are AGGREGATES, the same for every visitor; the tier is applied at render. The
// table changes once a night, so an hour in instance memory is safe and keeps a crawl over a
// community's ~hundreds of addresses at one read. A failed read (null) is not kept.
const HOUR = 60 * 60 * 1000;
const memoCommunity = ttlMemo(readCommunity, (c, r) => `${c.trim()}|${r.trim()}`, {
  ttlMs: HOUR,
  max: 3000,
  keep: (v) => v !== null,
});
const memoFsa = ttlMemo(readFsa, (f, t) => `${f}|${t.trim()}`, { ttlMs: HOUR, max: 3000, keep: (v) => v !== null });

/** Every row for a community (all types, per-bedroom and all-bedroom). [] on no data or error. */
export async function getCommunityPeerRows(city: string, cityRegion: string): Promise<PeerFactsRow[]> {
  try {
    return (await memoCommunity(city, cityRegion)) ?? [];
  } catch {
    return [];
  }
}

/** The FSA + type row (fallback level 3). null on no data or error. */
export async function getFsaPeerRow(fsa: string | null, subType: string): Promise<PeerFactsRow | null> {
  if (!fsa || !subType.trim()) return null;
  try {
    return await memoFsa(fsa, subType);
  } catch {
    return null;
  }
}

/**
 * CONSUMER-ONLY. This home's peer key (type, bedrooms above grade, community, FSA) read by
 * listing key from raw_vow_sold — VOW Listing Information. Call it solely inside a
 * getConsumer()-confirmed branch, like getSoldGatedByKey. Never memoized. Opt-outs return null.
 */
export async function getPeerKeyGated(listingKey: string): Promise<PeerKey | null> {
  try {
    const { data, error } = await getServiceRoleClient()
      .from("raw_vow_sold")
      .select("city, city_region, postal_code, unparsed_address, property_sub_type, bedrooms_above_grade, internet_display_optout, internet_address_optout")
      .eq("listing_key", listingKey)
      .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS))
      .maybeSingle();
    if (error) throw error;
    const row = data as Record<string, unknown> | null;
    if (!row || row.internet_display_optout === true || row.internet_address_optout === true) return null;
    const subType = String(row.property_sub_type ?? "").trim();
    if (!subType) return null;
    const beds = num(row.bedrooms_above_grade);
    return {
      city: String(row.city ?? "").trim(),
      cityRegion: String(row.city_region ?? "").trim(),
      fsa: fsaOf(row.unparsed_address as string | null, row.postal_code as string | null),
      subType,
      beds: beds == null ? null : Math.min(Math.max(Math.round(beds), 0), 5),
    };
  } catch (err) {
    console.error("[peerFacts] peer key read failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The section's inputs for one /address page. The community rows (aggregates, the same for
 * every visitor) are read for everyone. The peer KEY (this home's type + bedrooms) is VOW
 * Listing Information, so it is read ONLY when `isConsumer` is true — anonymous renders
 * never pick a group. Best-effort: any failure yields no group and no rows.
 */
export async function loadPeerFacts(
  pub: { id: string; city: string; cityRegion: string },
  isConsumer: boolean
): Promise<{ group: PeerGroup | null; community: PeerFactsRow[] }> {
  try {
    const communityP = getCommunityPeerRows(pub.city, pub.cityRegion);
    if (!isConsumer) return { group: null, community: await communityP };
    const key = await getPeerKeyGated(pub.id);
    if (!key) return { group: null, community: await communityP };
    const same = key.city === pub.city.trim() && key.cityRegion === pub.cityRegion.trim();
    const [community, keyCommunity, fsa] = await Promise.all([
      communityP,
      same ? communityP : getCommunityPeerRows(key.city, key.cityRegion),
      getFsaPeerRow(key.fsa, key.subType),
    ]);
    return { group: pickPeerGroup(key, keyCommunity, fsa), community };
  } catch {
    return { group: null, community: [] };
  }
}

/** Test hook: drop the per-instance memo. */
export function _clearPeerFactsMemo(): void {
  memoCommunity.clear();
  memoFsa.clear();
}
