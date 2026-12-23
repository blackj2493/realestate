import type { MetadataRoute } from "next";
import { OUTLOOK_CITIES } from "@/lib/data/outlookCities";
import { HOME_VALUE_CITIES, homeValuePath } from "@/lib/homeValue/content";
import { STUDY_CITIES } from "@/lib/data/studyCities";
import { openHousesPath } from "@/lib/openHouses/paths";
import { PRICE_BANDS, priceBandFilter, priceBandPath } from "@/lib/listings/priceBands";
import { LEADERBOARDS, leaderboardFilter, leaderboardPath } from "@/lib/listings/leaderboards";
import { posCityHubs } from "@/lib/data/powerOfSaleListings";
import {
  cityHubsWithInventory,
  neighbourhoodHubsForSitemap,
  COMMERCIAL_ACTIVE_FILTER,
} from "@/lib/listings/cityHubs";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");

// Refresh daily (matches the ETL cadence).
//
// This file declares the STATIC and HUB routes ONLY. Listing URLs moved to
// src/app/listings/sitemap.ts and the /data tree to src/app/data/sitemap.ts, both on
// 2026-09-15, because this file had reached 47,646 of the protocol's 50,000-URL cap —
// where Google rejects the entire file rather than the overflow. The note about sold and
// terminated listings being emitted-but-noindexed moved with them, to the listings file.
export const revalidate = 86400;

const HUB_MIN = 5; // don't sitemap a city hub that would render thin (the hub noindexes < 3)

/**
 * Crawlable city-hub URLs (/property/on/{city}) — the internal-link entry points to
 * listings (the Command Center is a client-only WebGL map Googlebot can't crawl).
 * cityHubsWithInventory groups the Typesense City facet by normalized slug, so
 * district-split cities (Toronto C0x, London S/N/E) consolidate into one hub each, with
 * only hubs that clear HUB_MIN active listings emitted. Best-effort ([] on any Typesense
 * failure), so the listing sitemap below is never affected.
 */
async function cityHubRoutes(): Promise<MetadataRoute.Sitemap> {
  // City hubs + the persona hubs (cap-rate investor 2c, top-schools 2d) + the
  // neighbourhood hubs (2e). City/persona hubs are each counted over their OWN
  // sub-population so we never sitemap a hub that would render thin/noindex; the
  // neighbourhood enumeration applies the same >= HUB_MIN floor per (city, region).
  const [cityHubs, capRateHubs, schoolHubs, walkableHubs, newBuildHubs, devHubs, hoodHubs, commercialHubs] = await Promise.all([
    cityHubsWithInventory(HUB_MIN),
    cityHubsWithInventory(HUB_MIN, "ExtrapolatedCapRate:>0"),
    cityHubsWithInventory(HUB_MIN, "BestSchoolScoreNearby:>0"),
    // Walkable filter MUST match the hub page's WALKABLE_KM (most-walkable/page.tsx).
    cityHubsWithInventory(HUB_MIN, "NearestGroceryKm:<=1.5"),
    // New-build filter MUST match NEW_BUILD_FILTER (new-construction/page.tsx).
    cityHubsWithInventory(HUB_MIN, "(ApproximateAge:=`New` || ApproximateAge:=`0-5`)"),
    // Dev filter MUST match PRIME_FILTER (development-potential/page.tsx).
    cityHubsWithInventory(HUB_MIN, "multi_unit_status:=`PRIME_CANDIDATE`"),
    neighbourhoodHubsForSitemap(HUB_MIN),
    // Commercial hub tree (commercial-gap Phase 2) — counted over its OWN population.
    cityHubsWithInventory(HUB_MIN, "", COMMERCIAL_ACTIVE_FILTER),
  ]);
  // Price-band hubs ("homes for sale in {city} under $1 million"), each counted with the SAME
  // filter the page uses (priceBandFilter), so no thin band is sitemapped.
  const bandHubs = await Promise.all(
    PRICE_BANDS.map(async (b) => (await cityHubsWithInventory(HUB_MIN, priceBandFilter(b))).map(({ slug }) => ({ slug, band: b }))),
  );
  // Listing leaderboards (longest on market, biggest price cuts), counted with the page's filter.
  const boardHubs = await Promise.all(
    LEADERBOARDS.map(async (b) => (await cityHubsWithInventory(HUB_MIN, leaderboardFilter(b))).map(({ slug }) => ({ slug, board: b }))),
  );
  return [
    ...cityHubs.map(({ slug }) => ({
      url: `${SITE_URL}/property/on/${slug}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    ...capRateHubs.map(({ slug }) => ({
      url: `${SITE_URL}/investments/${slug}/highest-cap-rate`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...schoolHubs.map(({ slug }) => ({
      url: `${SITE_URL}/family/${slug}/top-rated-schools`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...walkableHubs.map(({ slug }) => ({
      url: `${SITE_URL}/lifestyle/${slug}/most-walkable`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...newBuildHubs.map(({ slug }) => ({
      url: `${SITE_URL}/lifestyle/${slug}/new-construction`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...devHubs.map(({ slug }) => ({
      url: `${SITE_URL}/investments/${slug}/development-potential`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...hoodHubs.map(({ citySlug, hoodSlug }) => ({
      url: `${SITE_URL}/property/on/${citySlug}/${hoodSlug}`,
      changeFrequency: "daily" as const,
      priority: 0.6,
    })),
    ...bandHubs.flat().map(({ slug, band }) => ({
      url: `${SITE_URL}${priceBandPath(slug, band)}`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...boardHubs.flat().map(({ slug, board }) => ({
      url: `${SITE_URL}${leaderboardPath(slug, board)}`,
      changeFrequency: "daily" as const,
      priority: 0.6,
    })),
    ...commercialHubs.map(({ slug }) => ({
      url: `${SITE_URL}/commercial/on/${slug}`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
  ];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/properties`, changeFrequency: "hourly", priority: 0.9 },
    // /property = the crawlable city directory (top of the hub tree); /properties is the
    // client-only terminal Googlebot can't crawl.
    { url: `${SITE_URL}/property`, changeFrequency: "daily", priority: 0.9 },
    // Seller pages: "how much is my house worth in {city}" (2026-11). Their facts change nightly.
    { url: `${SITE_URL}${homeValuePath()}`, changeFrequency: "daily", priority: 0.9 },
    ...HOME_VALUE_CITIES.map((c) => ({ url: `${SITE_URL}${homeValuePath(c.slug)}`, changeFrequency: "daily" as const, priority: 0.8 })),
    // "open houses {city} this week" (2026-11-26): one stable URL per city, new homes every day.
    { url: `${SITE_URL}${openHousesPath()}`, changeFrequency: "daily", priority: 0.8 },
    ...STUDY_CITIES.map((c) => ({ url: `${SITE_URL}${openHousesPath(c.slug)}`, changeFrequency: "daily" as const, priority: 0.7 })),
    // /new-homes-hst was in no sitemap at all (found 2026-11-08).
    { url: `${SITE_URL}/new-homes-hst`, changeFrequency: "weekly", priority: 0.8 },
    // In no sitemap until 2026-11-09. Static text, so no lastmod (see withLastmod).
    { url: `${SITE_URL}/glossary`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE_URL}/assistant-app`, changeFrequency: "monthly", priority: 0.5 },
    // "How much will I keep when I sell my house" (2026-12). Static text.
    { url: `${SITE_URL}/sale-proceeds`, changeFrequency: "monthly", priority: 0.7 },
    // Former Wahi and Houseful users (2026-12): both portals wound down in November 2026.
    { url: `${SITE_URL}/wahi-alternative`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/operated-by`, changeFrequency: "yearly", priority: 0.3 },
  ];

  // The /data trackers and findings MOVED OUT of this file to src/app/data/sitemap.ts
  // (/data/sitemap.xml) on 2026-09-15. Search Console reports coverage per sitemap, and
  // eleven high-value pages mixed into ~47,600 listing URLs were unobservable — the
  // "discovered" count told us nothing about whether any of them had ever been crawled.
  // They are declared in robots.ts alongside this file. Do not re-add them here: two
  // sitemaps claiming the same URL is not an error, but it puts the number you are trying
  // to read back out of reach.

  // Listing URLs MOVED OUT of this file to src/app/listings/sitemap.ts
  // (/listings/sitemap/{n}.xml) on 2026-09-15. This file had reached 47,646 of the
  // protocol's 50,000-URL cap, and at the cap Google rejects the ENTIRE file — not the
  // overflow — so every hub in here would have stopped being discovered at once, with a
  // green build and no error anywhere. Listings are the part that grows with market
  // activity, so listings are the part that left; this file is now ~28,900 and stable.
  //
  // Do not re-add them. Two sitemaps claiming the same URL is not an error, but it makes
  // the per-sitemap coverage numbers in Search Console unreadable, which is half of why
  // the split was worth doing.
  const hubRoutes = await cityHubRoutes();

  // Power-of-sale lists ("power of sale homes {city}", 2026-11): Ontario + the 15 board cities.
  const posRoutes: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/power-of-sale`, changeFrequency: "daily", priority: 0.8 },
    ...OUTLOOK_CITIES.map((c) => ({ url: `${SITE_URL}/power-of-sale/${c.slug}`, changeFrequency: "daily" as const, priority: 0.7 })),
    // Cities outside the 15 with power-of-sale homes for sale now (2026-11-25), same list the pages use.
    ...(await posCityHubs())
      .filter((h) => !OUTLOOK_CITIES.some((c) => c.slug === h.slug))
      .map((h) => ({ url: `${SITE_URL}/power-of-sale/${h.slug}`, changeFrequency: "daily" as const, priority: 0.6 })),
    // "why is my house not selling" (2026-11): Ontario + the 15 board cities.
    { url: `${SITE_URL}/house-not-selling`, changeFrequency: "weekly", priority: 0.8 },
    ...OUTLOOK_CITIES.map((c) => ({ url: `${SITE_URL}/house-not-selling/${c.slug}`, changeFrequency: "weekly" as const, priority: 0.7 })),
  ];

  return withLastmod([...staticRoutes, ...posRoutes, ...hubRoutes], new Date());
}

/** Pages whose text does not change with the nightly data, so a lastmod would be false. */
const STATIC_PATHS = new Set(["/new-homes-hst", "/glossary", "/assistant-app", "/wahi-alternative", "/sale-proceeds", "/operated-by"]);

/**
 * lastmod = the build/revalidate time for every data-driven URL. Their figures and listings
 * are rebuilt from the nightly sync, so "changed today" is true (this file revalidates daily).
 * Bing documents lastmod as a freshness signal for its AI answers, and none of these URLs had
 * one before 2026-11-09. Static-text pages get none: a lastmod that moves without a change
 * teaches the crawler to ignore it.
 */
export function withLastmod(routes: MetadataRoute.Sitemap, now: Date): MetadataRoute.Sitemap {
  return routes.map((r) => {
    const path = r.url.replace(SITE_URL, "") || "/";
    return STATIC_PATHS.has(path) || r.lastModified ? r : { ...r, lastModified: now };
  });
}
