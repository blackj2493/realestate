/**
 * "My home" on the dashboard: the one home a user owns, and what the market says about it.
 * Pure; myHomeServer.ts fetches, this decides. Unit-tested in myHome.test.ts.
 *
 * WHAT IT SAYS ABOUT VALUE, AND WHY NOT AN ESTIMATE. The AVM's median error is ~11.5% (16–20%
 * above $1.5M), so "your home is worth $812,400" would be false precision on the one number an
 * owner checks hardest. The section instead states what homes like theirs actually sold for
 * nearby in the last 12 months: the middle half (p25–p75) and the middle sale, from the same
 * cohort and RPC as the saved-home cards (cardFacts.cohortForHome, migration 182). Real sales,
 * a stated sample size, no model.
 *
 * Individual nearby sales are VOW Listing Information: consumers only, each with its listing
 * brokerage (TRREB §6.3(c)), never truncated.
 */

import { parseAddress, streetNamesMatch } from "@/lib/watchlist/disposition";

export const HOME_TYPES = ["Detached", "Semi-Detached", "Townhouse", "Condo Apartment"] as const;
export type HomeType = (typeof HOME_TYPES)[number];

export const MAX_BEDS = 12;
export const MAX_ADDRESS = 200;

export interface HomeInput {
  address: string;
  subType: HomeType;
  /** null = not given (the comps then pool every bedroom count). */
  beds: number | null;
}

export interface OwnerHome extends HomeInput {
  unit: string | null;
  city: string;
  cityRegion: string | null;
  postal: string | null;
  lat: number;
  lng: number;
}

export function isHomeType(v: unknown): v is HomeType {
  return typeof v === "string" && (HOME_TYPES as readonly string[]).includes(v);
}

/** Validate what the client sends. null = unusable (the route answers 400). */
export function cleanHomeInput(raw: unknown): HomeInput | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const address = typeof r.address === "string" ? r.address.replace(/\s+/g, " ").trim() : "";
  // An address needs a civic number; anything else is a street or a city, not a home.
  if (address.length < 5 || address.length > MAX_ADDRESS || !/^\s*(?:[a-z0-9-]+\s*-\s*)?\d/i.test(address)) return null;
  if (!isHomeType(r.subType)) return null;
  let beds: number | null = null;
  if (r.beds != null && r.beds !== "") {
    const n = typeof r.beds === "number" ? r.beds : Number(r.beds);
    if (!Number.isInteger(n) || n < 0 || n > MAX_BEDS) return null;
    beds = n;
  }
  return { address, subType: r.subType, beds };
}

/** A stored row (snake_case) back into an OwnerHome, or null if it is not one. */
export function homeFromRow(row: unknown): OwnerHome | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (typeof r.address !== "string" || typeof r.city !== "string" || !isHomeType(r.sub_type)) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const beds = r.beds == null ? null : Number(r.beds);
  return {
    address: r.address,
    unit: typeof r.unit === "string" && r.unit ? r.unit : null,
    city: r.city,
    cityRegion: typeof r.city_region === "string" && r.city_region ? r.city_region : null,
    postal: typeof r.postal === "string" && r.postal ? r.postal : null,
    lat,
    lng,
    subType: r.sub_type,
    beds: beds != null && Number.isInteger(beds) ? beds : null,
  };
}

/**
 * The MLS community a point sits in, from the communities of the nearest sold homes (sold data
 * is dense per house, so it settles boundaries the geocoder's neighbourhood names do not).
 * Votes arrive nearest first; the leader needs a clear majority of the nearest ten, else the
 * caller falls back to the FSA rung rather than borrow the wrong community's prices.
 */
export function pickCommunity(votes: readonly string[]): string | null {
  const near = votes.map((v) => v.trim()).filter(Boolean).slice(0, 10);
  if (near.length < 3) return null;
  const counts = new Map<string, number>();
  for (const v of near) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let bestN = 0;
  for (const [v, n] of counts) {
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return bestN / near.length > 0.5 ? best : null;
}

export interface NearbySale {
  id: string;
  address: string;
  closePrice: number;
  soldDateMs: number;
  subType: string | null;
  beds: number | null;
  baths: number | null;
  brokerage: string | null;
  /** The listing's photo, for the small sold-home cards. */
  imageUrl?: string | null;
}

/** Map a raw sold sub-type onto the four home types, or null for anything else. */
export function homeTypeOf(subType: string | null | undefined): HomeType | null {
  const s = (subType ?? "").toLowerCase();
  if (!s) return null;
  if (s.includes("semi")) return "Semi-Detached";
  if (s.includes("town") || s.includes("row")) return "Townhouse";
  if (s.includes("condo") || s.includes("apartment") || s.includes("co-op") || s.includes("co-ownership")) return "Condo Apartment";
  if (s.includes("detached")) return "Detached";
  return null;
}

/**
 * The nearby sales to show: same home type, bedrooms within one when known, newest first.
 * The subject's own address is dropped (an owner does not need their own sale as a comp).
 * Returns at most `max`; fewer, or none, when there are not that many like it.
 */
export function comparableSales(
  sales: readonly NearbySale[],
  home: { address: string; subType: HomeType; beds: number | null },
  max = 3
): NearbySale[] {
  const own = parseAddress(home.address);
  const isOwn = (address: string) => {
    const p = parseAddress(address);
    return !!own.streetNumber && p.streetNumber === own.streetNumber && p.unit === own.unit && streetNamesMatch(p.streetName, own.streetName);
  };
  return sales
    .filter((s) => s.closePrice > 0 && homeTypeOf(s.subType) === home.subType)
    .filter((s) => home.beds == null || s.beds == null || Math.abs(s.beds - home.beds) <= 1)
    .filter((s) => !isOwn(s.address))
    .sort((a, b) => b.soldDateMs - a.soldDateMs)
    .slice(0, max);
}

/** "3 bd · 2 ba" from whatever is known. */
export function bedsBaths(beds: number | null, baths: number | null): string {
  const parts: string[] = [];
  if (beds != null) parts.push(`${beds} bd`);
  if (baths != null) parts.push(`${baths} ba`);
  return parts.join(" · ");
}

/** "Detached, 3 bedrooms" / "Condo apartment" for the section header. */
export function homeLabel(h: { subType: HomeType; beds: number | null }): string {
  const t = h.subType === "Condo Apartment" ? "Condo apartment" : h.subType === "Semi-Detached" ? "Semi-detached" : h.subType;
  return h.beds == null ? t : `${t}, ${h.beds} ${h.beds === 1 ? "bedroom" : "bedrooms"}`;
}

/**
 * "Your competition": homes like this one for sale near it, from the public IDX actives
 * (nearbyForSale typeMix). The biggest matching slice is used whole, so the count, the median
 * ask and the median days come from the same listings. `nearest100` is true when more homes
 * are for sale in the radius than the 100 nearest the slices are built from.
 */
export interface Competition {
  count: number;
  medianAsking: number | null;
  medianDaysListed: number | null;
  nearest100: boolean;
  /** The nearest homes like it for sale (IDX, public), for the small cards. At most 6. */
  homes: ForSaleHome[];
}

export interface ForSaleHome {
  id: string;
  address: string;
  price: number;
  beds: number | null;
  baths: number | null;
  /** Days listed, this campaign. */
  dom: number | null;
  imageUrl: string | null;
  /** Mandatory display (TRREB §6.3(c)). */
  brokerage: string | null;
}

export const MAX_FOR_SALE_CARDS = 6;

export function competitionFor(
  typeMix: readonly { label: string; count: number; medianAsking: number | null; medianDaysListed: number | null }[],
  subType: HomeType,
  totalFound: number,
  listings: readonly (ForSaleHome & { subType: string | null })[] = []
): Competition | null {
  const slice = typeMix
    .filter((t) => homeTypeOf(t.label) === subType && t.count > 0)
    .sort((a, b) => b.count - a.count)[0];
  if (!slice) return null;
  // `listings` arrive nearest first (all types); keep the ones like this home.
  const homes = listings
    .filter((l) => l.price > 0 && homeTypeOf(l.subType) === subType)
    .slice(0, MAX_FOR_SALE_CARDS)
    .map(({ id, address, price, beds, baths, dom, imageUrl, brokerage }) => ({ id, address, price, beds, baths, dom, imageUrl, brokerage }));
  return {
    count: slice.count,
    medianAsking: slice.medianAsking,
    medianDaysListed: slice.medianDaysListed,
    nearest100: totalFound > 100,
    homes,
  };
}

/** An OREB area ("7711 - Barrhaven - Half Moon Bay") is in Ottawa, whatever the geocoder's city. */
const OREB_AREA = /^\d{4}\s*-\s*/;

/**
 * The city to look the home up under in city-level data. The geocoder names Ottawa homes
 * by former municipality ("Nepean", "Kanata"), which no published table uses.
 */
export function marketCityFor(home: { city: string; cityRegion: string | null }): string {
  return home.cityRegion && OREB_AREA.test(home.cityRegion) ? "Ottawa" : home.city;
}

/** One city's same-home price change, for the home's type (data/price-change.json). */
export interface HomePriceChange {
  city: string;
  slug: string;
  pct: number;
  significant: boolean;
  /** "detached homes", "semi-detached homes and townhouses", "condo apartments", "homes". */
  what: string;
}

const PRICE_GROUP: Record<HomeType, { key: "detached" | "semiTown" | "condoApt"; what: string }> = {
  Detached: { key: "detached", what: "detached homes" },
  "Semi-Detached": { key: "semiTown", what: "semi-detached homes and townhouses" },
  Townhouse: { key: "semiTown", what: "semi-detached homes and townhouses" },
  "Condo Apartment": { key: "condoApt", what: "condo apartments" },
};

type ChangeLike = { pct: number; significant: boolean } | null;

/**
 * The city's same-home change for this type of home, else for all homes. null when the city
 * is not one of the published cities (34 in Dec 2026).
 */
export function priceChangeFor(
  cities: readonly { city: string; slug: string; all: ChangeLike; byType: Record<string, ChangeLike> }[],
  city: string,
  subType: HomeType
): HomePriceChange | null {
  const area = cities.find((c) => c.city.toLowerCase() === city.trim().toLowerCase());
  if (!area) return null;
  const group = PRICE_GROUP[subType];
  const byType = area.byType[group.key];
  const c = byType ?? area.all;
  if (!c) return null;
  return { city: area.city, slug: area.slug, pct: c.pct, significant: c.significant, what: byType ? group.what : "homes" };
}
