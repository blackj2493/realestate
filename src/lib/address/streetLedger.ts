/**
 * Street sale ledger — every recorded sale on the subject's STREET from the full
 * raw_vow_sold archive (~2yr+), for the address-profile "street ledger" card.
 *
 * SERVER-ONLY (service-role Supabase). THE GATE IS STRUCTURAL:
 *  - getStreetLedgerPublic() → COUNT only. A sale count is the established anon
 *    teaser (SaleHistorySection: "N prior sales on record"); no price, date, year,
 *    or address ever reaches the anonymous render path.
 *  - getStreetLedgerGated() → full rows; call ONLY after getConsumer() confirms a
 *    registered consumer.
 *
 * LOCALITY RULE (the fragmented-market landmine, see [[region-aliases-fragmented-markets]]):
 * the profile's city comes from the GEOCODER's municipal naming ("Nepean"), while the
 * VOW feed files the same street under OREB area names ("Barrhaven") — an exact city
 * filter finds NOTHING. So the SQL filters by street token only, and rows are verified
 * in JS: strict street-name match (streetNamesMatch) + a locality check that accepts
 * postal-FSA equality first, then city equality/prefix, then shared Ottawa-group
 * membership. Flat-column ilike scan, cached 6h per (street, city, fsa) so the
 * force-dynamic profile page doesn't re-scan 280k rows. The two seller opt-out
 * flags are the only `raw_payload` reads. They are fetched in a SEPARATE primary-key
 * query for the verified candidates: in the scan query Postgres evaluated them for
 * every token match before the sort, and that detoast drained the Disk IO budget
 * (2026-10-24, see fetchLedger). The token scan uses the pg_trgm index from
 * migration 158.
 *
 * The scan itself is the cost that matters, and it is not always survivable: a very
 * common token ("Yonge") has been seen to exceed the statement timeout, in which case
 * the query returns null and the card renders nothing. It fails closed — but that is
 * why a street with obvious sales can show no ledger.
 */
import { unstable_cache } from "next/cache";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { parseAddress, streetNamesMatch } from "@/lib/watchlist/disposition";
import { OTTAWA_AREAS } from "@/lib/dashboard/ottawaAreas";
import { isOptedOutValue } from "@/lib/compliance/internetDisplay";
import { soldAddressHref } from "@/lib/search/searchTarget";
import { extractListingKey } from "@/lib/listings/listingPath";

/**
 * Leases live in raw_vow_sold too, and are excluded by the feed's own
 * transaction_type (migration 104) rather than by a price threshold. The old
 * `close_price >= 50_000` proxy inferred "this is a sale" from "this cost a lot",
 * which quietly dropped 482 genuine low-price sales and would admit the first
 * lease to close above the line.
 */
const SALE_TRANSACTION_TYPE = "For Sale";
const MIN_CLOSE_PRICE = 1;
const MAX_SALES = 80;
const SCAN_LIMIT = 200; // headroom: the street token can match other municipalities
const CACHE_SECONDS = 6 * 3600;
/** Rows the card shows (StreetLedgerCard MAX_DOTS) — the only ones that need a photo. */
export const CARD_PHOTOS = 10;

const OTTAWA_SET = new Set(OTTAWA_AREAS.map((a) => a.toLowerCase()));

export interface LedgerSale {
  listingKey: string;
  /** Street address only ("761 Cappamore Drive"). */
  address: string;
  /** The ROW's own city, not the subject's — the locality rule above accepts an OREB
   *  area name ("Barrhaven") for a geocoder city ("Nepean"), so the two differ. The
   *  card needs the row's value to build that record's canonical /address URL. */
  city: string;
  closePrice: number;
  /** Date-only ISO string ("2024-05-13") — render with timeZone:'UTC' (MEDIUM-18). */
  dateISO: string;
  subType: string | null;
  /** Bedrooms above grade, and below grade (the "+1"). */
  beds?: number | null;
  bedsBelow?: number | null;
  baths?: number | null;
  /** covered_spaces: garage spaces as the listing states them (0, 1, 1.5, 2...). The
   *  size band is not carried: it is a 500 sq ft range, not a measurement. */
  garage?: number | null;
  /** raw GarageType ("None", "Attached", "Underground"...). Only "None" lets a 0 read as
   *  "no garage": about 1 in 6 freehold rows with 0 spaces still name a garage type. */
  garageType?: string | null;
  /** "2-Storey", "Bungalow", ... */
  style?: string | null;
  /** Listing brokerage — mandatory with listing details (TRREB §6.3(c)). */
  brokerage?: string | null;
  /** First photo URL (VOW field: consumer render only, like every other value here). */
  photo?: string | null;
}

/** A NUMERIC column arrives as a string via PostgREST; null for anything unusable. */
function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export interface StreetLedgerGated {
  streetLabel: string;
  count: number;
  /** Newest first, capped at MAX_SALES post-verification. */
  sales: LedgerSale[];
}

export interface StreetLedgerPublic {
  streetLabel: string;
  count: number;
}

/**
 * The keyed /address URL for one ledger row, or null when the row must render without a
 * link. Lives here, beside the shape it reads, so the rule is testable without a render.
 *
 * Two rows get no link:
 *  - one whose key `extractListingKey` rejects. That is the ROUTE's own parser, so a key
 *    it cannot read would fall through to the key-less resolution ladder and 404. Linking
 *    only what the route can parse is what keeps every rendered link live.
 *  - the subject itself, which is the page the reader is already on. Compared
 *    case-insensitively because the route param is whatever the URL carried.
 *
 * Note this cannot answer whether the RECORD is still displayable — the seller opt-out is
 * enforced in the query above, so an opted-out row never reaches a link in the first place.
 */
export function ledgerRowHref(
  sale: Pick<LedgerSale, "listingKey" | "address" | "city">,
  subjectKey?: string | null
): string | null {
  const key = extractListingKey(sale.listingKey);
  if (!key) return null;
  if (key === (subjectKey ?? "").trim().toUpperCase()) return null;
  return soldAddressHref(sale.address, sale.city, key);
}

/** Longest distinctive street token (≥4 chars) for the SQL ilike probe. */
function probeToken(streetName: string): string | null {
  const tokens = streetName.split(/\s+/).filter((t) => t.length >= 4);
  if (!tokens.length) return null;
  return tokens.sort((a, b) => b.length - a.length)[0];
}

/** "K2J 6W3" / "k2j6w3" → "K2J"; null when unusable. Exported for tests. */
export function fsaOf(postal: string | null | undefined): string | null {
  const p = (postal ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]\d[A-Z]/.test(p) ? p.slice(0, 3) : null;
}

/**
 * Same locality? Geocoder city vs feed OREB naming never string-matches reliably, so:
 * FSA equality (strongest) → city equality/prefix ("Toronto" vs "Toronto C01",
 * "London" vs "London South") → both sides members of the Ottawa area group.
 * Exported for tests.
 */
export function localityMatch(
  profileCity: string,
  profileFsa: string | null,
  rowCity: string,
  rowRegion: string,
  rowFsa: string | null
): boolean {
  if (profileFsa && rowFsa && profileFsa === rowFsa) return true;
  const pc = profileCity.toLowerCase().trim();
  for (const rc of [rowCity.toLowerCase().trim(), rowRegion.toLowerCase().trim()]) {
    if (!rc || !pc) continue;
    if (rc === pc) return true;
    if (pc.length >= 4 && (rc.startsWith(pc) || pc.startsWith(rc))) return true;
    if (OTTAWA_SET.has(rc) && (pc === "ottawa" || OTTAWA_SET.has(pc))) return true;
  }
  return false;
}

/**
 * The candidates whose seller allows display, in their original order. Either switch
 * removes the row — the ledger exists to publish an address. A candidate with NO flag
 * row is removed too: the gate fails closed. Exported for tests.
 */
export function keepDisplayable<T extends { listingKey: string }>(
  candidates: T[],
  flagRows: Array<Record<string, unknown>>
): T[] {
  const allowed = new Set<string>();
  for (const f of flagRows) {
    if (isOptedOutValue(f.internet_display) || isOptedOutValue(f.internet_address_display)) continue;
    allowed.add(String(f.listing_key ?? ""));
  }
  return candidates.filter((c) => allowed.has(c.listingKey));
}

const fetchLedger = unstable_cache(
  async (streetName: string, city: string, fsa: string | null): Promise<StreetLedgerGated | null> => {
    const token = probeToken(streetName);
    if (!token) return null;
    try {
      const sb = getServiceRoleClient();
      const safeToken = token.replace(/[%_,()]/g, "");
      // Flat columns only. The seller opt-out flags live in raw_payload, and Postgres
      // evaluates a `raw_payload->>` alias in the SCAN, below the sort — so asking for
      // them here detoasted the payload of EVERY token match, not the SCAN_LIMIT rows
      // returned ("Main": 1,276 detoasts for 200 rows, 2026-10-24). At ~4k uncached
      // calls a day that was ~100 GB/day of disk reads and drained the Supabase Disk IO
      // budget. The flags are now read in a second, primary-key query for the
      // candidates that survive the street + locality check (at most SCAN_LIMIT).
      const { data, error } = await sb
        .from("raw_vow_sold")
        .select(
          "listing_key, unparsed_address, city, city_region, close_price, purchase_contract_date, property_sub_type, " +
            "bedrooms_above_grade, bedrooms_below_grade, bathrooms_total_integer, covered_spaces, architectural_style"
        )
        .ilike("unparsed_address", `%${safeToken}%`)
        .eq("transaction_type", SALE_TRANSACTION_TYPE)
        .gte("close_price", MIN_CLOSE_PRICE)
        .order("purchase_contract_date", { ascending: false })
        .limit(SCAN_LIMIT);
      if (error || !data) {
        if (error) console.error("[streetLedger] query failed:", error.message);
        return null;
      }

      const candidates: LedgerSale[] = [];
      for (const r of data as unknown as Array<Record<string, unknown>>) {
        const rowAddress = typeof r.unparsed_address === "string" ? r.unparsed_address : "";
        const parsed = parseAddress(rowAddress);
        if (!streetNamesMatch(streetName, parsed.streetName)) continue;
        if (
          !localityMatch(
            city,
            fsa,
            typeof r.city === "string" ? r.city : "",
            typeof r.city_region === "string" ? r.city_region : "",
            fsaOf(parsed.postal)
          )
        )
          continue;
        const close = Number(r.close_price); // NUMERIC arrives as a string via PostgREST
        const dateISO = typeof r.purchase_contract_date === "string" ? r.purchase_contract_date : "";
        if (!(close >= MIN_CLOSE_PRICE) || !dateISO) continue;
        candidates.push({
          listingKey: String(r.listing_key ?? ""),
          address: rowAddress.split(",")[0].trim(),
          city: typeof r.city === "string" ? r.city : "",
          closePrice: close,
          dateISO: dateISO.slice(0, 10),
          subType: typeof r.property_sub_type === "string" && r.property_sub_type ? r.property_sub_type : null,
          beds: num(r.bedrooms_above_grade),
          bedsBelow: num(r.bedrooms_below_grade),
          baths: num(r.bathrooms_total_integer),
          garage: num(r.covered_spaces),
          garageType: null,
          style: str(r.architectural_style),
          brokerage: null,
          photo: null,
        });
      }

      // Seller opt-out (internetDisplay.ts, PR #475). This card prints a street
      // address and a close price, so the switches that take the listing and
      // address pages down have to reach it too.
      //
      // Nothing else can reach it. #475 works by keeping opted-out records OUT of
      // the two Typesense collections (plus purgeInternetDisplayOptOuts.ts for the
      // documents already there). This card does not read an index — it reads
      // raw_vow_sold directly, which is where the opt-out itself is recorded. So a
      // purged record stays purged everywhere except here unless the gate is on
      // this read. Verified 2026-09-02: C13661766 (188 Maplehurst Avenue, the home
      // #475 was written for) carries both flags false and still matched this scan.
      let flags: Array<Record<string, unknown>> = [];
      if (candidates.length) {
        const res = await sb
          .from("raw_vow_sold")
          .select(
            "listing_key, " +
              "internet_display:raw_payload->>InternetEntireListingDisplayYN, " +
              "internet_address_display:raw_payload->>InternetAddressDisplayYN, " +
              // Same detoast as the two flags above (one raw_payload read per row), so
              // the brokerage and the garage type cost nothing extra.
              "office:raw_payload->>ListOfficeName, " +
              "garage_type:raw_payload->>GarageType"
          )
          .in(
            "listing_key",
            candidates.map((c) => c.listingKey)
          );
        // Fail closed: without the flags no row can be shown.
        if (res.error || !res.data) {
          if (res.error) console.error("[streetLedger] opt-out read failed:", res.error.message);
          return null;
        }
        // Through `unknown`: supabase-js cannot type a `->>` JSON alias, so it widens the
        // whole row to GenericStringError and a direct cast no longer overlaps.
        flags = res.data as unknown as Array<Record<string, unknown>>;
      }
      const office = new Map(flags.map((f) => [String(f.listing_key ?? ""), str(f.office)]));
      const garageType = new Map(flags.map((f) => [String(f.listing_key ?? ""), str(f.garage_type)]));
      const sales = keepDisplayable(candidates, flags)
        .slice(0, MAX_SALES)
        .map((c) => ({ ...c, brokerage: office.get(c.listingKey) ?? null, garageType: garageType.get(c.listingKey) ?? null }));

      // First photo, for the rows the card shows only (photos is a TOASTed jsonb array:
      // read it by primary key for at most CARD_PHOTOS rows, never in the scan).
      const shown = sales.slice(0, CARD_PHOTOS).map((c) => c.listingKey);
      if (shown.length) {
        const ph = await sb.from("raw_vow_sold").select("listing_key, photo:photos->0->>u").in("listing_key", shown);
        if (!ph.error && ph.data) {
          const byKey = new Map(
            (ph.data as unknown as Array<Record<string, unknown>>).map((r) => [String(r.listing_key ?? ""), str(r.photo)])
          );
          for (const c of sales) if (byKey.has(c.listingKey)) c.photo = byKey.get(c.listingKey) ?? null;
        }
        // A failed photo read costs the pictures, never the ledger.
      }

      // Title-case the street for display ("cappamore drive" → "Cappamore Drive").
      const streetLabel = streetName.replace(/\b[a-z]/g, (c) => c.toUpperCase());
      return { streetLabel, count: sales.length, sales };
    } catch (err) {
      console.error("[streetLedger] failed:", err);
      return null;
    }
  },
  // v3: rows carry the garage in place of the size band. A new key so 6h-old cached
  // entries without it are not served to the new card.
  ["street-ledger", "v3"],
  { revalidate: CACHE_SECONDS }
);

/** Parse the subject street; null when the address has no usable street name. */
function subjectStreet(address: string, city: string): string | null {
  const parsed = parseAddress(`${address}, ${city}`);
  return parsed.streetName || null;
}

/** CONSUMER-ONLY full ledger. Call only inside a getConsumer()-confirmed branch. */
export async function getStreetLedgerGated(
  address: string,
  city: string,
  postal: string | null
): Promise<StreetLedgerGated | null> {
  const street = subjectStreet(address, city);
  if (!street) return null;
  return fetchLedger(street, city, fsaOf(postal));
}

/** Anonymous-safe: sale COUNT + street label only — no values leave this function. */
export async function getStreetLedgerPublic(
  address: string,
  city: string,
  postal: string | null
): Promise<StreetLedgerPublic | null> {
  const street = subjectStreet(address, city);
  if (!street) return null;
  const full = await fetchLedger(street, city, fsaOf(postal));
  if (!full) return null;
  return { streetLabel: full.streetLabel, count: full.count };
}
