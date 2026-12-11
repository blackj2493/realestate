/**
 * Server side of the dashboard's My home section: resolve a typed address into a stored home,
 * and gather what the market says about it. Rules in myHome.ts; this file only fetches.
 *
 * Every fact is fetched independently and fails on its own: a dead Typesense node costs the
 * nearby-sales list, not the whole section. A failed fact is `null` plus a flag, never a false
 * "nothing sold near you".
 */

import { geocodeCached } from "@/lib/address/resolveProfile";
import { getSoldAreaVotes, getSoldNearGated } from "@/lib/address/soldNearPoint";
import { getNearbyForSale } from "@/lib/address/nearbyForSale";
import { parseAddress } from "@/lib/watchlist/disposition";
import { cohortForHome, type SoldRange } from "./cardFacts";
import { cachedRange } from "./cardFactsServer";
import { temperatureFrom, type MarketTemperature } from "./marketTemperature";
import { cachedTemperature } from "./marketTemperatureServer";
import { getPriceChangeData } from "@/lib/data/priceChange";
import {
  comparableSales,
  competitionFor,
  marketCityFor,
  pickCommunity,
  priceChangeFor,
  type Competition,
  type HomeInput,
  type HomePriceChange,
  type NearbySale,
  type OwnerHome,
} from "./myHome";

/** Ontario's bounding box, as in migration 185's CHECKs. A hit outside it is not a home here. */
const inOntario = (lat: number, lng: number) => lat >= 41 && lat <= 57 && lng >= -96 && lng <= -74;

const FOR_SALE_RADIUS_KM = 2;

/** A fact whose read failed, as opposed to one that found nothing. */
const FAILED: unique symbol = Symbol("failed");

/**
 * A typed address → the home to store, or null when the geocoder finds no civic address in
 * Ontario. The community comes from the nearest sold homes ON THAT STREET first, then from
 * the nearest sold homes at all; with no clear winner it stays null and the comps use the FSA.
 */
export async function resolveHome(input: HomeInput): Promise<OwnerHome | null> {
  const parsed = parseAddress(input.address);
  if (!parsed.streetNumber || !parsed.streetName) return null;
  // The unit is not geocodable (Mapbox returns the building), so it is kept from the input.
  const street = input.address.split(",")[0].replace(/^\s*[a-z0-9]+\s*-\s*(?=\d)/i, "").trim();
  const rest = input.address.split(",").slice(1).join(",").trim();
  const geo = await geocodeCached([street, rest || null, "Ontario"].filter(Boolean).join(", "));
  if (!geo || !geo.city || !inOntario(geo.lat, geo.lng)) return null;

  const [onStreet, nearby] = await Promise.all([
    getSoldAreaVotes(geo.lat, geo.lng, 0.5, 15, parsed.streetName),
    getSoldAreaVotes(geo.lat, geo.lng, 0.6, 15),
  ]);
  const cityRegion = pickCommunity(onStreet) ?? pickCommunity(nearby);
  const postal = geo.postal && /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(geo.postal) ? geo.postal : null;

  return {
    address: geo.label.replace(/\b[a-z]/g, (c) => c.toUpperCase()).slice(0, 200),
    unit: parsed.unit ? parsed.unit.toUpperCase().slice(0, 20) : null,
    city: geo.city.slice(0, 100),
    cityRegion: cityRegion ? cityRegion.slice(0, 100) : null,
    postal,
    lat: geo.lat,
    lng: geo.lng,
    subType: input.subType,
    beds: input.beds,
  };
}

export interface HomeFacts {
  /** What homes like this sold for nearby, 12 months. null: too few sales or no area key. */
  range: SoldRange | null;
  rangeFailed?: true;
  /** The latest like-for-like sales within 2 km, 90 days (VOW: consumers only). */
  sales: NearbySale[];
  salesFailed?: true;
  /** Homes for sale within FOR_SALE_RADIUS_KM (IDX, public). null when the search failed. */
  forSale: { total: number; radiusKm: number } | null;
  /** Homes like this one for sale nearby (IDX, public). null: none, or the search failed. */
  competition: Competition | null;
  /** Same-home price change in the city for this type (published aggregate, public). */
  priceChange: HomePriceChange | null;
  /** The home's city market (migration 183). null when it failed or has no rows. */
  temperature: MarketTemperature | null;
  /** The region `temperature` is for: the city, or the home's area when the city has no rows. */
  temperatureArea?: string;
}

/**
 * The section's facts. `withVow` false (not a consumer) skips every VOW read and returns
 * only the public for-sale count; the route marks the rest locked.
 */
export async function buildHomeFacts(home: OwnerHome, opts: { withVow: boolean; nowMs?: number }): Promise<HomeFacts> {
  const nowMs = opts.nowMs ?? Date.now();
  const nearbyP = getNearbyForSale(home.lat, home.lng, { radiusKm: FOR_SALE_RADIUS_KM }).catch(() => null);
  const forSaleP = nearbyP.then((r) => (r ? { total: r.totalFound, radiusKm: r.radiusKm } : null));
  const competitionP = nearbyP
    .then((r) => (r ? competitionFor(r.typeMix ?? [], home.subType, r.totalFound, r.listings ?? []) : null))
    .catch(() => null);
  let priceChange: HomePriceChange | null = null;
  try {
    priceChange = priceChangeFor(getPriceChangeData().cities, marketCityFor(home), home.subType);
  } catch (e) {
    console.warn("[myHome] price change failed:", (e as Error)?.message ?? e);
  }

  if (!opts.withVow) {
    const [forSale, competition] = await Promise.all([forSaleP, competitionP]);
    return { range: null, sales: [], forSale, competition, priceChange, temperature: null };
  }

  const cohort = cohortForHome(
    { cityRegion: home.cityRegion, postalCode: home.postal, subType: home.subType, beds: home.beds },
    nowMs
  );
  const rangeP: Promise<SoldRange | null | typeof FAILED> = cohort
    ? cachedRange(cohort).catch((e) => {
        console.warn("[myHome] range failed:", (e as Error)?.message ?? e);
        return FAILED as typeof FAILED;
      })
    : Promise.resolve(null);
  const salesP: Promise<NearbySale[] | typeof FAILED> = getSoldNearGated(home.lat, home.lng, { maxEvents: 50, eventWindowDays: 90 }).then((r) =>
    r ? comparableSales(r.events, home) : FAILED
  );
  // The geocoder's city ("Nepean") is often not a market region; the home's area is.
  const readTemp = (region: string) =>
    cachedTemperature(region, temperatureFrom(nowMs))
      .then((t) => (t && t.points.length > 0 ? { t, region } : null))
      .catch((e) => {
        console.warn("[myHome] temperature failed:", (e as Error)?.message ?? e);
        return null;
      });
  // A city with rows but too few sales for a verdict ("Nepean") also falls back to the area.
  const tempP = readTemp(home.city).then(async (hit) => {
    if (hit?.t.verdict || !home.cityRegion) return hit;
    return (await readTemp(home.cityRegion)) ?? hit;
  });

  const [range, sales, forSale, competition, temperature] = await Promise.all([rangeP, salesP, forSaleP, competitionP, tempP]);
  const facts: HomeFacts = {
    range: range === FAILED ? null : range,
    sales: sales === FAILED ? [] : sales,
    forSale,
    competition,
    priceChange,
    temperature: temperature?.t ?? null,
  };
  if (temperature) facts.temperatureArea = temperature.region;
  if (range === FAILED) facts.rangeFailed = true;
  if (sales === FAILED) facts.salesFailed = true;
  return facts;
}
