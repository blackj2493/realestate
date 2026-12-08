/**
 * Listing leaderboard page — /property/{prov}/{city}/longest-on-market and /biggest-price-cuts
 * (boards in src/lib/listings/leaderboards.ts). Same pattern as the price-band hub
 * (under/[price]/page.tsx): server-rendered, hourly revalidate, Typesense only, IDX notice,
 * thin pages noindexed, brokerage on every card. Each card carries its rank and the metric.
 *
 * Active IDX listings only; no sold data. Deterministic copy.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { Building2 } from "lucide-react";
import { searchListings, type ListingDocument } from "@/lib/typesense/client";
import { PropertyCard } from "@/components/PropertyCard";
import { listingDays, marketDays, toCardData } from "@/lib/listings/listingCardData";
import ListingComplianceNotice from "@/components/legal/ListingComplianceNotice";
import HubFaq from "@/components/seo/HubFaq";
import CityTopicLinks from "@/components/seo/CityTopicLinks";
import { deslugCity } from "@/lib/listings/listingPath";
import { citiesForHubSlug, cityFilterClause } from "@/lib/listings/cityHubs";
import { HOMES_ONLY_FILTER } from "@/lib/listings/priceBands";
import { LEADERBOARDS, leaderboardBySlug, leaderboardPath, priceCut, type LeaderboardSlug } from "@/lib/listings/leaderboards";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { metaDescription } from "@/lib/seo/metaDescription";
import { SUBREDDIT_URL } from "@/lib/brand";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
const PER_PAGE = 24;
const MIN_INDEXABLE = 3;
/** "Stale" for the longest-on-market summary: 90+ true days. */
const STALE_DAYS = 90;

const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const num = (n: number) => n.toLocaleString("en-CA");

const COPY: Record<LeaderboardSlug, { h1: (city: string) => string; title: (city: string) => string; og: string; order: string; measure: string }> = {
  "longest-on-market": {
    h1: (c) => `Homes for Sale Longest in ${c}`,
    title: (c) => `Longest-Listed Homes for Sale in ${c} | PureProperty`,
    og: "Longest on market",
    order: "Most true days on market first",
    measure:
      "True days on market count from the start of the current campaign and carry across relists. A home taken off the market and listed again within 35 days does not restart at day 0, as the MLS® listing count does.",
  },
  "biggest-price-cuts": {
    h1: (c) => `Biggest Price Cuts on Homes for Sale in ${c}`,
    title: (c) => `Homes With the Biggest Price Cuts in ${c} | PureProperty`,
    og: "Biggest price cuts",
    order: "Largest cut in dollars first",
    measure:
      "The cut is the drop from the first asking price to the current one, across relists. Cuts over 25% of the first ask are left out as likely data errors.",
  },
};

export const getLeaderboard = cache(async (citySlug: string, boardSlug: LeaderboardSlug) => {
  const board = leaderboardBySlug(boardSlug)!;
  const empty = { board, listings: [] as ListingDocument[], totalFound: 0, allFound: 0, staleFound: 0 };
  const { cities } = await citiesForHubSlug(citySlug);
  if (cities.length === 0) return empty;
  const base = `${cityFilterClause(cities)} && TransactionType:=\`For Sale\` && PropertyType:!=Commercial && ${HOMES_ONLY_FILTER}`;
  try {
    const longest = board.slug === "longest-on-market";
    const now = Date.now();
    const staleCutoff = now - STALE_DAYS * 86_400_000;
    const [res, byEntry, all, stale] = await Promise.all([
      searchListings({ query: "*", rawFilterBy: `${base} && ${board.metricFilter}`, perPage: longest ? 100 : PER_PAGE, sortBy: board.sortBy, sortOrder: "desc" }),
      // TrueDom is frozen at index time, so its order alone misses old listings whose TrueDom
      // stopped counting. The oldest current listings are the other half of the candidates;
      // both are re-ranked on marketDays below.
      longest
        ? searchListings({ query: "*", rawFilterBy: `${base} && EntryTimestamp:>0`, perPage: 100, sortBy: "EntryTimestamp", sortOrder: "asc" })
        : Promise.resolve({ listings: [] as ListingDocument[] }),
      searchListings({ query: "*", rawFilterBy: base, perPage: 0, countOnly: true }),
      longest
        ? searchListings({
            query: "*",
            rawFilterBy: `${base} && (TrueDom:>=${STALE_DAYS} || (EntryTimestamp:>0 && EntryTimestamp:<=${staleCutoff}))`,
            perPage: 0,
            countOnly: true,
          })
        : Promise.resolve({ totalFound: 0 }),
    ]);
    let listings = res.listings;
    if (longest) {
      const seen = new Set<string>();
      listings = [...res.listings, ...byEntry.listings]
        .filter((d) => !seen.has(d.id) && !!seen.add(d.id))
        .sort((a, b) => marketDays(b, now) - marketDays(a, now))
        .slice(0, PER_PAGE);
    }
    return { board, listings, totalFound: res.totalFound, allFound: all.totalFound, staleFound: stale.totalFound };
  } catch (err) {
    console.error(`[Leaderboard] query failed for "${citySlug}" ${boardSlug}:`, err);
    return empty;
  }
});

function summaryFor(slug: LeaderboardSlug, cityName: string, d: Awaited<ReturnType<typeof getLeaderboard>>): string {
  const top = d.listings[0];
  if (!top) return `No homes for sale in ${cityName} qualify right now.`;
  const share = (n: number) => (d.allFound > 0 ? ` (${Math.round((n / d.allFound) * 100)}% of the ${num(d.allFound)} homes for sale)` : "");
  if (slug === "longest-on-market") {
    return `${num(d.staleFound)} homes for sale in ${cityName} have been on the market ${STALE_DAYS} days or more, counting relists${share(d.staleFound)}. The longest: ${num(marketDays(top))} days.`;
  }
  const cut = priceCut(top);
  return `${num(d.totalFound)} homes for sale in ${cityName} have cut their price at least once${share(d.totalFound)}.${cut ? ` The largest cut: ${money(cut.drop)}, ${cut.pct.toFixed(1)}% off a first ask of ${money(cut.firstAsk)}.` : ""}`;
}

export async function leaderboardMetadata(prov: string, city: string, slug: LeaderboardSlug): Promise<Metadata> {
  const data = await getLeaderboard(city, slug);
  const cityName = deslugCity(city);
  const copy = COPY[slug];
  const canonical = `${SITE_URL}${leaderboardPath(city, data.board, prov.toLowerCase())}`;
  const title = copy.title(cityName);
  const description = metaDescription(`${summaryFor(slug, cityName, data)} Active MLS® listings, refreshed hourly.`);
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: { canonical },
    robots: data.totalFound >= MIN_INDEXABLE ? undefined : { index: false, follow: true },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: "PureProperty",
      type: "website",
      images: [ogImageUrl({ eyebrow: copy.og, title: cityName, subtitle: "Active MLS® listings, refreshed hourly." })],
    },
  };
}

function MetricLine({ slug, doc, rank }: { slug: LeaderboardSlug; doc: ListingDocument; rank: number }) {
  const cut = slug === "biggest-price-cuts" ? priceCut(doc) : null;
  const days = listingDays(doc);
  return (
    <p className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="terminal-font font-bold text-muted-foreground">#{rank}</span>
      {slug === "longest-on-market" ? (
        <>
          <span className="font-semibold text-foreground">{num(marketDays(doc))} true days on market</span>
          {/* The current listing's own count (the card's day badge) — the relist gap. */}
          {days != null && (
            <span className="text-muted-foreground">
              · listing says: {days === 0 ? "Today" : `${num(days)} ${days === 1 ? "day" : "days"}`}
            </span>
          )}
        </>
      ) : cut ? (
        <span className="font-semibold text-foreground">
          −{money(cut.drop)} ({cut.pct.toFixed(1)}%) from {money(cut.firstAsk)}
        </span>
      ) : null}
    </p>
  );
}

export default async function ListingLeaderboard({ prov, city, slug }: { prov: string; city: string; slug: LeaderboardSlug }) {
  const data = await getLeaderboard(city, slug);
  const { board, listings, totalFound } = data;
  const cityName = deslugCity(city);
  const copy = COPY[slug];
  const p = prov.toLowerCase();
  const canonical = `${SITE_URL}${leaderboardPath(city, board, p)}`;
  const summary = summaryFor(slug, cityName, data);

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Properties", item: `${SITE_URL}/properties` },
      { "@type": "ListItem", position: 3, name: cityName, item: `${SITE_URL}/property/${p}/${city}` },
      { "@type": "ListItem", position: 4, name: board.label, item: canonical },
    ],
  };

  return (
    <main className="min-h-app bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />
      <div className="mx-auto max-w-[1400px] px-4 py-8">
        <nav className="mb-4 text-sm text-muted-foreground">
          <Link href="/" className="hover:text-cyan-600 dark:hover:text-cyan-400">Home</Link>
          <span className="mx-2">/</span>
          <Link href={`/property/${p}/${city}`} className="hover:text-cyan-600 dark:hover:text-cyan-400">{cityName}</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">{board.label}</span>
        </nav>

        <header className="mb-6">
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">{copy.h1(cityName)}</h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {summary} {copy.order}; refreshed hourly from the MLS®.
          </p>
          <p className="mt-2 max-w-3xl text-xs leading-relaxed text-muted-foreground">{copy.measure}</p>
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Other lists">
            {LEADERBOARDS.map((b) =>
              b.slug === board.slug ? (
                <span key={b.slug} className="rounded-full border border-foreground/40 px-3 py-1 text-xs font-medium">{b.label}</span>
              ) : (
                <Link
                  key={b.slug}
                  href={leaderboardPath(city, b, p)}
                  className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                >
                  {b.label}
                </Link>
              ),
            )}
            <Link
              href={`/property/${p}/${city}`}
              className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
            >
              All homes in {cityName}
            </Link>
            {/* The subreddit posts these lists city by city; readers arrive from there. */}
            <a
              href={SUBREDDIT_URL}
              rel="noopener"
              className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
            >
              Discuss on r/PurePropertyCA
            </a>
          </div>
        </header>

        {listings.length > 0 ? (
          <ol className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {listings.map((doc, i) => (
              <li key={doc.id}>
                <MetricLine slug={slug} doc={doc} rank={i + 1} />
                <PropertyCard property={toCardData(doc)} showSaveButton={false} />
              </li>
            ))}
          </ol>
        ) : (
          <div className="rounded-lg border border-border bg-card/40 p-8 text-center text-muted-foreground">
            <Building2 className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p>No homes qualify at the moment.</p>
            <Link href={`/property/${p}/${city}`} className="mt-3 inline-block text-sm text-cyan-700 dark:text-cyan-400 hover:text-cyan-600 dark:hover:text-cyan-300">
              All homes for sale in {cityName} →
            </Link>
          </div>
        )}

        {totalFound > 0 && (
          <HubFaq
            faqs={
              slug === "longest-on-market"
                ? [
                    { q: `Which homes have been for sale the longest in ${cityName}?`, a: summary },
                    { q: "What are true days on market?", a: copy.measure },
                  ]
                : [
                    { q: `Which homes in ${cityName} have cut their price the most?`, a: summary },
                    { q: "How is the price cut measured?", a: copy.measure },
                  ]
            }
          />
        )}

        <div className="mx-auto max-w-3xl">
          <CityTopicLinks citySlug={city} />
        </div>
        <div className="mt-8">
          <ListingComplianceNotice />
        </div>
      </div>
    </main>
  );
}
