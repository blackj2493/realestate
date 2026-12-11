import type { ListingDocument } from "@/lib/typesense/client";
import type { PropertyCardData } from "@/components/PropertyCard";

/**
 * Days since the current listing went up, counted at render time. `calculatedDOM` is NOT
 * that: the transformer stamps it once at first sync and never refreshes it, so a home
 * synced on day 0 read "New / Today" for as long as it stayed listed (2026-12-06: 14,547
 * for-sale docs at 0; Mississauga's 1382 Aldo Drive showed "Today" 101 days in).
 * EntryTimestamp (ms) is the current listing's start; the stale field is the fallback.
 */
export function listingDays(doc: Pick<ListingDocument, "EntryTimestamp" | "calculatedDOM">, now = Date.now()): number | undefined {
  if (doc.EntryTimestamp && doc.EntryTimestamp > 0) return Math.max(0, Math.floor((now - doc.EntryTimestamp) / 86_400_000));
  return doc.calculatedDOM ?? undefined;
}

/**
 * True days on market at render time. `TrueDom` is written when the doc is indexed and does not
 * grow afterwards (2026-12-07: 57% of for-sale docs lagged their own listing age by >3 days,
 * median 26, max 515; 82 Dalhousie St read 893 days on a 1,018-day listing). Days across relists
 * can never be fewer than the current listing's age, so take the higher of the two: the same
 * GREATEST(true_dom, listing age) the region RPCs use.
 */
export function marketDays(doc: Pick<ListingDocument, "TrueDom" | "EntryTimestamp" | "calculatedDOM">, now = Date.now()): number {
  return Math.max(doc.TrueDom ?? 0, listingDays(doc, now) ?? 0);
}

/** The fields the day counts read, loose enough for any doc shape in the app. */
export interface DayFields {
  TrueDom?: number | null;
  EntryTimestamp?: number | null;
  calculatedDOM?: number | null;
}

/**
 * marketDays for callers that used `TrueDom ?? calculatedDOM ?? fallback`: null (so the
 * caller's own fallback applies) when the doc carries none of the three fields. Every
 * reader of the frozen `calculatedDOM` goes through this or listingDays (follow-up to #762).
 */
export function knownMarketDays(doc: DayFields, now = Date.now()): number | null {
  const hasEntry = doc.EntryTimestamp != null && doc.EntryTimestamp > 0;
  if (doc.TrueDom == null && !hasEntry && doc.calculatedDOM == null) return null;
  return marketDays(doc as Pick<ListingDocument, "TrueDom" | "EntryTimestamp" | "calculatedDOM">, now);
}

/** listingDays for loose doc shapes; null when neither field is present. */
export function knownListingDays(doc: DayFields, now = Date.now()): number | null {
  return listingDays(doc as Pick<ListingDocument, "EntryTimestamp" | "calculatedDOM">, now) ?? null;
}

/**
 * Map a Typesense ListingDocument → PropertyCardData for the server-rendered hub grids.
 * Shared by the city hubs and the investor hubs. Brokerage (ListOfficeName) is carried
 * through so every card satisfies TRREB §6.3(c). NOTE: never map proprietary/gated
 * metrics (cap rate, true DOM) onto the card — those stay behind the velvet rope.
 */
export function toCardData(doc: ListingDocument): PropertyCardData {
  return {
    id: doc.id,
    listingId: doc.id,
    address: doc.UnparsedAddress ?? "Address unavailable",
    city: doc.City ?? "",
    price: doc.ListPrice ?? 0,
    previousPrice: doc.OriginalListPrice,
    propertyType: doc.PropertySubType ?? doc.PropertyType ?? "",
    bedrooms: doc.BedroomsTotal ?? 0,
    bathrooms: doc.BathroomsTotalInteger ?? 0,
    squareFeet: doc.BuildingAreaTotal,
    daysOnMarket: listingDays(doc),
    brokerage: doc.ListOfficeName,
    photoUrl: doc.thumbnailUrl ?? doc.primaryImageUrl ?? null,
    maintenance: doc.AssociationFee,
  };
}
