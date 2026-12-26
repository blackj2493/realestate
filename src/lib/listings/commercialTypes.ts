/**
 * Type sections of the commercial city hub (/commercial/{prov}/{city}).
 *
 * WHY (GSC 2026-12-26): people search "storefront for sale brantford", "office for sale
 * windsor", "warehouse for sale markham". The hub showed one mixed list and never used those
 * words. Each section groups MLS PropertySubType values under the word people type. The feed
 * has no separate "storefront" type, so storefront and retail are one section.
 */
import { searchListings, type ListingDocument } from "@/lib/typesense/client";

export const COMMERCIAL_SECTIONS = [
  { id: "storefronts", heading: "Storefronts and retail space", one: "storefront or retail space", many: "storefronts and retail spaces", subTypes: ["Commercial Retail", "Store W Apt/Office"] },
  { id: "offices", heading: "Offices", one: "office", many: "offices", subTypes: ["Office"] },
  { id: "warehouses", heading: "Warehouses and industrial", one: "warehouse or industrial property", many: "warehouses and industrial properties", subTypes: ["Industrial"] },
  { id: "businesses", heading: "Businesses", one: "business", many: "businesses", subTypes: ["Sale Of Business"] },
  { id: "investment", heading: "Investment properties", one: "investment property", many: "investment properties", subTypes: ["Investment"] },
  { id: "land", heading: "Land and farms", one: "land or farm listing", many: "land and farm listings", subTypes: ["Land", "Farm"] },
] as const;
export type CommercialSection = (typeof COMMERCIAL_SECTIONS)[number];

export const SECTION_SIZE = 12;
/** Below this many priced listings a median says little, so the page leaves it out. */
export const MIN_FOR_MEDIAN = 5;
/** $1 and per-square-foot figures sit in ListPrice; a small business can really ask $20,000. */
const REAL_PRICE = "ListPrice:>=10000";

export function sectionFilter(section: CommercialSection): string {
  return `PropertySubType:=[${section.subTypes.map((s) => `\`${s}\``).join(", ")}]`;
}

/** PropertySubType facet → sections that hold listings, with their counts, in page order. */
export function sectionCounts(facet: Record<string, number>): { section: CommercialSection; count: number }[] {
  return COMMERCIAL_SECTIONS.map((section) => ({
    section,
    count: section.subTypes.reduce((n, s) => n + (facet[s] ?? 0), 0),
  })).filter((s) => s.count > 0);
}

/** 1-based rank(s) of the middle value(s) in a sorted list of n. */
export function medianRanks(n: number): number[] {
  if (n < 1) return [];
  return n % 2 ? [(n + 1) / 2] : [n / 2, n / 2 + 1];
}

/** "3 offices", "1 office". */
export function countLabel(section: CommercialSection, count: number): string {
  return `${count.toLocaleString("en-CA")} ${count === 1 ? section.one : section.many}`;
}

/** Exact median asking price: read the middle row(s) by rank, so no search returns a long list. */
async function medianAsk(filter: string): Promise<number | null> {
  const rawFilterBy = `${filter} && ${REAL_PRICE}`;
  const { totalFound } = await searchListings({ query: "*", rawFilterBy, countOnly: true });
  if (totalFound < MIN_FOR_MEDIAN) return null;
  const rows = await Promise.all(
    medianRanks(totalFound).map((page) =>
      searchListings({ query: "*", rawFilterBy, sortBy: "ListPrice", sortOrder: "asc", perPage: 1, page }),
    ),
  );
  const prices = rows.map((r) => r.listings[0]?.ListPrice).filter((p): p is number => typeof p === "number");
  if (prices.length !== rows.length) return null;
  return prices.reduce((a, b) => a + b, 0) / prices.length;
}

export interface SectionData {
  section: CommercialSection;
  count: number;
  listings: ListingDocument[];
  median: number | null;
}

/** Newest listings and the median ask of one section. `cityFilter` already holds city + commercial class. */
export async function loadSection(cityFilter: string, section: CommercialSection, count: number): Promise<SectionData> {
  const filter = `${cityFilter} && ${sectionFilter(section)}`;
  const [cards, median] = await Promise.all([
    searchListings({ query: "*", rawFilterBy: filter, perPage: SECTION_SIZE, sortBy: "EntryTimestamp", sortOrder: "desc" }),
    // The median is extra: the listings must still show when it fails.
    medianAsk(filter).catch(() => null),
  ]);
  return { section, count, listings: cards.listings, median };
}
