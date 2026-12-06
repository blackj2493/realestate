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
