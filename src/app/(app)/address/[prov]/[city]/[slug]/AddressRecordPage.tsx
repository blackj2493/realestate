/**
 * Public address page — /address/{prov}/{city}/{street-slug}-{KEY} (Phase 4).
 *
 * The Zolo/HouseSigma model for sold/off-market properties: the page exists publicly and
 * ranks for the street address, but VOW Listing Information (sold price/date, beds/baths,
 * photos, brokerage) is shown ONLY to a signed-in registered consumer. Anonymous visitors
 * and Googlebot see address + neighbourhood + PUBLIC school/walkability context, the
 * SOLD/LEASED/OFF-MARKET status KIND (a public signal — the same one /properties already
 * shows anon; no price/date; audit R24a), plus a REDACTED teaser (the consumer's "Sale
 * history" card with labels/structure only — every value a placeholder that never carries
 * data) and a locked photo frame (only when the record actually has media, so "see photos"
 * is never a false promise). No price and no photo URL is ever fetched or rendered on the
 * anon path — the teaser just makes the gate legible and pushes the free sign-up.
 *
 * GATE (structural, stricter than Zolo's blur):
 *   - getSoldPublicByKey() uses Typesense include_fields → only address/city/region/geo
 *     are returned for the public render. It also fetches primaryImageUrl purely to derive
 *     a `hasPhoto` existence bit, discarding the URL (see soldByKey.ts) — the bit, not the
 *     media, reaches the anon UI.
 *   - getConsumer() (server-side) decides; the VOW fetches (getSoldGatedByKey +
 *     getSoldMediaByKey, which sources the real gallery) run ONLY inside the isConsumer
 *     branch, so VOW fields/photos are never fetched — let alone rendered — for anonymous
 *     users. The anon teaser is pure <Redact> placeholders; no gated value hits the DOM.
 *
 * Compliance: address is public-record; every value + photo stays behind the VOW login.
 * Deterministic (no LLM, §4).
 *
 * TWO ROUTES RENDER THIS MODULE (2026-12-21, Vercel cost):
 *   - page.tsx (/address/...): dynamic, per request, reads the session.
 *   - /anon/address/...: ISR, `anonymous: true`. The middleware rewrites a visitor with
 *     no auth cookie and a keyed slug to it, so crawlers and anonymous readers share one
 *     cached render. getConsumer() is never called there, so the cached HTML is always
 *     the public view: no VOW value can enter it.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { GraduationCap, Footprints, Lock, MapPin, Images } from "lucide-react";
import { extractListingKey, deslugCity, cityHubSlug } from "@/lib/listings/listingPath";
import CityTopicLinks from "@/components/seo/CityTopicLinks";
import { studyCitySlugForFeedCity } from "@/lib/data/studyCities";
import { cityHrefOrMap } from "@/lib/listings/cityHubs";
import { getSoldPublicByKey, getSoldGatedByKey, getSoldMediaByKey, hasFullListingRow, getRecentSoldPublicNearPoint, type SoldPublic } from "@/lib/sold/soldByKey";
import SoldAddressLinks from "@/components/address/SoldAddressLinks";
import { getSaleRecordByKeyGated } from "@/lib/address/saleRecord";
import SaleRecordCard from "@/components/address/SaleRecordCard";
import { resolveAddressSlug } from "@/lib/address/resolveProfile";
import AddressProfileView from "@/components/address/AddressProfileView";
import AreaInsights from "@/components/address/AreaInsights";
import SellingPlanCard from "@/components/address/SellingPlanCard";
import HomeReportCard from "@/components/address/HomeReportCard";
import TrackAddressCard from "@/components/address/TrackAddressCard";
import PropertyGallery from "@/app/(app)/properties/[id]/PropertyGallery";
import { Redact, UnlockCta } from "@/components/Property/teaserPrimitives";
import { Suspense } from "react";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { assignSchools } from "@/lib/schools/nearestSchools";
import { assignAmenities, NO_AMENITY_KM } from "@/lib/amenities/nearestAmenities";
import ListingComplianceNotice from "@/components/legal/ListingComplianceNotice";
import PeerFactsSection from "@/components/address/PeerFactsSection";
import { loadPeerFacts } from "@/lib/address/peerFacts";
import { sanitizeOriginalListPrice } from "@/lib/listing/originalListPrice";
import { metaDescription } from "@/lib/seo/metaDescription";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
const NEARBY_SOLD_KM = 1.5; // walkable radius — keeps the links genuinely "near this home"
const NEARBY_SOLD_MAX = 9; // enough to interlink the tree, short enough to stay a sidebar

/** Public neighbourhood context (EQAO schools + Overture walkability) — best-effort. */
function publicContext(loc: [number, number] | null) {
  if (!loc) return null;
  try {
    const s = assignSchools(loc);
    const a = assignAmenities(loc);
    const grocery = a.NearestGroceryKm < NO_AMENITY_KM ? a.NearestGroceryKm : null;
    return {
      bestElem: s.BestElementaryScore > 0 ? s.BestElementaryScore : null,
      bestSec: s.BestSecondaryScore > 0 ? s.BestSecondaryScore : null,
      elemName: s.ElemPublicSchool || s.ElemCatholicSchool || "",
      groceryKm: grocery,
      groceryName: a.NearestGroceryName || "",
    };
  } catch {
    return null; // data files unavailable at runtime → degrade to address-only
  }
}

export async function addressMetadata(prov: string, city: string, slug: string): Promise<Metadata> {
  const key = extractListingKey(slug);
  const pub = key ? await getSoldPublicByKey(key) : null;
  if (!pub) {
    // Key-less slug → the profile ladder (ADDRESS_PROFILES_PLAN P1). Profiles are
    // noindex for v1 (unbounded URL space); redirect kinds get placeholder metadata.
    const resolved = key ? null : await resolveAddressSlug(city, slug);
    if (resolved?.kind === "profile") {
      const p = resolved.profile;
      const canonical = `${SITE_URL}/address/${prov.toLowerCase()}/${city}/${slug}`;
      return {
        metadataBase: new URL(SITE_URL),
        title: `${p.address} | PureProperty`,
        description: metaDescription(`${p.address}${p.city ? `, ${p.city}` : ""} — homes for sale nearby, neighbourhood schools and walkability. Track this address free on PureProperty.`),
        alternates: { canonical },
        robots: { index: false, follow: true },
      };
    }
    return { title: "Property not found | PureProperty", robots: { index: false, follow: false } };
  }

  const canonical = `${SITE_URL}/address/${prov.toLowerCase()}/${city}/${slug}`;
  const cityName = pub.city || deslugCity(city);
  const title = `${pub.address} | PureProperty`;
  const description = `${pub.address}${cityName ? `, ${cityName}` : ""} — property details, neighbourhood schools and walkability. Sign in to PureProperty to see this home's sale history.`;
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description: metaDescription(description),
    alternates: { canonical },
    openGraph: { title: pub.address, description: metaDescription(description), url: canonical, siteName: "PureProperty", type: "website" },
  };
}

function GatedSection({ soldKey }: { soldKey: string }) {
  return <GatedSectionAsync soldKey={soldKey} />;
}

/** Rendered ONLY for a signed-in consumer — fetches + shows VOW Listing Information. */
async function GatedSectionAsync({ soldKey }: { soldKey: string }) {
  // The sale record (hero + full campaign ledger) is best-effort: when the vault/ledger
  // has nothing for this key, `record` is null and the render below degrades to the
  // original flat "Sale history" card unchanged.
  const [d, record] = await Promise.all([getSoldGatedByKey(soldKey), getSaleRecordByKeyGated(soldKey)]);
  if (!d) return null;
  const fmt = (n?: number) => (typeof n === "number" && n > 0 ? `$${Math.round(n).toLocaleString()}` : "—");
  const soldDate =
    typeof d.PurchaseContractDate === "number" && d.PurchaseContractDate > 0
      ? // Epoch encodes a date-only value at UTC midnight — timeZone:'UTC' keeps the
        // rendered day server-TZ-independent (audit MEDIUM-18).
        new Date(d.PurchaseContractDate).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
      : null;
  const isSold = !d.DealType || d.DealType === "sold" || d.DealType === "leased";
  // With the hero card rendering the price/date story, the flat card carries only the
  // physical facts; without it (no record), it keeps its original price/date rows.
  const hasHero = !!record?.latestSale;
  const rows: [string, string][] = [
    ...(hasHero
      ? []
      : ([
          [d.DealType === "leased" ? "Leased price" : isSold ? "Sold price" : "Last list price", fmt(isSold ? d.ClosePrice : (sanitizeOriginalListPrice(d.OriginalListPrice, d.ListPrice) ?? d.ListPrice))],
          [d.DealType === "leased" ? "Leased on" : isSold ? "Sold on" : "Removed on", soldDate ?? "—"],
        ] as [string, string][])),
    ["Beds", d.BedroomsTotal ? String(d.BedroomsTotal) : "—"],
    ["Baths", d.BathroomsTotalInteger ? String(d.BathroomsTotalInteger) : "—"],
    ["Size", d.BuildingAreaTotal ? `${Math.round(d.BuildingAreaTotal).toLocaleString()} sqft` : "—"],
    ["Type", d.PropertySubType || "—"],
  ];
  // Real gallery for the signed-in consumer — the full listings.media_urls array when the
  // listing still has a row there, else the sold-store thumbnail. VOW media, fetched ONLY
  // here (inside the consumer-gated branch) — never on the anonymous path.
  const media = await getSoldMediaByKey(soldKey, d.primaryImageUrl);
  return (
    <div className="mb-6 space-y-4">
      {/* Consumer-gated branch: `media` is the real gallery, so no locked teaser applies —
          the anonymous path renders AnonLocked and never reaches here. */}
      {media.length > 0 && <PropertyGallery images={media} listingKey={soldKey} />}
      <SaleRecordCard record={record} />
      <section className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.04] p-5">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
          {hasHero ? "Property facts" : "Sale history"}
        </h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-sm font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        {/* TRREB §6.3(c): brokerage shown with the listing details. */}
        <p className="mt-3 text-sm text-muted-foreground">Listed by {d.ListOfficeName || "Unknown"}</p>
      </section>
    </div>
  );
}

/**
 * Public transaction-status badge — the status KIND only (no price/date). Shown to anon AND
 * consumers so /address treats this signal the same way /properties already does for anon
 * (audit R24a). Rose = closed transaction (sold/leased); amber = off-market (de-list reason
 * stays gated, exactly as /properties nulls mlsStatus).
 */
function StatusBadge({ kind }: { kind: SoldPublic["dealKind"] }) {
  const label = kind === "sold" ? "SOLD" : kind === "leased" ? "LEASED" : "OFF MARKET";
  const cls =
    kind === "offmarket"
      ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
      : "bg-rose-500/15 text-rose-700 dark:text-rose-400";
  return (
    <span className={`rounded px-2 py-0.5 font-mono text-sm font-bold tracking-wider ${cls}`}>{label}</span>
  );
}

/** Status-aware copy for the price the gate withholds — mirrors the consumer row labels. */
function priceWordFor(kind: SoldPublic["dealKind"]): string {
  return kind === "leased" ? "lease price" : kind === "offmarket" ? "last price" : "sale price";
}

/**
 * Anonymous locked teaser — the SAME "Sale history" card a consumer sees, but redacted:
 * labels + structure only, every value a placeholder that never carries VOW data. A locked
 * photo frame appears ONLY when the record actually has media (hasPhoto), so "see photos"
 * is never a false promise. The status KIND (via the header badge) is public; the price is
 * not. This reveals no value or photo URL — it just makes the gate legible and pushes sign-up.
 */
const REDACTED_ROWS = ["Price", "Date", "Beds", "Baths", "Size", "Type"];

function AnonLocked({ hasPhoto, dealKind }: { hasPhoto: boolean; dealKind: SoldPublic["dealKind"] }) {
  const statusLine =
    dealKind === "sold" ? "This home has sold." : dealKind === "leased" ? "This home has been leased." : "This home is off-market.";
  const priceWord = priceWordFor(dealKind);
  return (
    <div className="mb-6 space-y-4">
      {hasPhoto && (
        <div className="relative h-[220px] overflow-hidden rounded-lg border border-border sm:h-[300px]">
          {/* Blurred frame stands in for the hero — a placeholder, no image URL is present. */}
          <div className="redact-skeleton absolute inset-0" aria-hidden="true" />
          <div className="absolute inset-0 flex items-center justify-center bg-background/40 backdrop-blur-[2px]">
            <span className="flex items-center gap-2 rounded-full border border-border bg-card/85 px-3 py-1.5 text-sm font-medium text-foreground">
              <Images className="h-4 w-4 text-cyan-700 dark:text-cyan-400" /> Photos locked
            </span>
          </div>
        </div>
      )}

      <section className="rounded-lg border border-border bg-card/40 p-5">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-foreground">
          <Lock className="h-4 w-4 text-cyan-700 dark:text-cyan-400" /> Sale history
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          {statusLine} Real estate boards require a free verified account to view its {priceWord}, history
          {hasPhoto ? " and photos" : ""}.
        </p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          {REDACTED_ROWS.map((label) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd>
                <Redact className="mt-0.5 h-4 w-16" />
              </dd>
            </div>
          ))}
        </dl>
        <UnlockCta
          label={hasPhoto ? `Sign up free to see the ${priceWord} & photos` : `Sign up free to see the ${priceWord}`}
          note="Sold data via TRREB VOW — for personal, non-commercial use."
        />
      </section>
    </div>
  );
}

export interface AddressRecordPageProps {
  prov: string;
  city: string;
  slug: string;
  /**
   * true on the cached /anon route: render the public view WITHOUT reading the session.
   * The middleware sends only keyed slugs from visitors with no auth cookie there.
   */
  anonymous: boolean;
}

export default async function AddressRecordPage({ prov, city, slug, anonymous }: AddressRecordPageProps) {
  const key = extractListingKey(slug);
  const pub: SoldPublic | null = key ? await getSoldPublicByKey(key) : null;
  if (!pub) {
    // Key-less slug: resolve instead of 404 (ADDRESS_PROFILES_PLAN P1).
    //  active → the listing page beats any profile; sold → canonical keyed gated page;
    //  geocoded/postal profile → render; nothing → notFound.
    const resolved = key ? null : await resolveAddressSlug(city, slug);
    if (resolved?.kind === "active") redirect(`/properties/${resolved.id}`);
    if (resolved?.kind === "sold") redirect(`/address/${prov.toLowerCase()}/${city}/${resolved.slug}`);
    if (resolved?.kind === "profile") {
      // Server-side auth decision — the profile page is auth-aware (a signed-in
      // consumer gets real sold-side data and no sign-up CTAs; the old render
      // showed "Members" walls to everyone, including members).
      const { isConsumer } = anonymous ? { isConsumer: false } : await getConsumer();
      return (
        <AddressProfileView
          profile={resolved.profile}
          provSlug={prov}
          citySlug={city}
          canonical={`${SITE_URL}/address/${prov.toLowerCase()}/${city}/${slug}`}
          isConsumer={isConsumer}
        />
      );
    }
    notFound();
  }

  // Server-side auth decision. The VOW fetch is gated behind this, and it also decides
  // whether the full-report redirect below fires. The cached anonymous route never reads
  // the session: its HTML is shared by every visitor.
  const { isConsumer } = anonymous ? { isConsumer: false } : await getConsumer();

  // Owner decision (2026-07-23): the FULL sold report (/properties/{key} — sold hero,
  // analytics, tour) wins while its listings row renders, so every in-app arrival path
  // (search, header bar, old links, profile chips) lands on the full report.
  //
  // It fires for a SIGNED-IN consumer ONLY. /properties/{key} resolves the true status
  // and sets robots:noindex on every non-active listing, so redirecting the anonymous
  // path pointed this INDEXABLE page at a NOINDEX one — measured 2026-09-02, that was
  // 66% of the 45,000 URLs in /addresses/sitemap.xml, i.e. the whole sold-address search
  // surface. The redirect also resolves after the shell has streamed, so Next degrades it
  // to a meta-refresh inside an HTTP 200: Googlebot got a 200 carrying ~705 characters of
  // nav and footer. Anonymous keeps the compliant public render (address + neighbourhood
  // context + redacted teaser) — staying here exposes no VOW value that the redirect hid.
  if (isConsumer && (await hasFullListingRow(pub.id))) redirect(`/properties/${pub.id}`);

  const cityName = pub.city || deslugCity(city);
  const provLabel = prov.toUpperCase();
  // Hub link only when a real hub holds inventory; else the map terminal centered on
  // this home (owner call 2026-07-24 — an empty hub shell is a dead-end click).
  const { href: cityHref, isHub: cityIsHub } = await cityHrefOrMap(cityName, prov, pub.location);
  const canonical = `${SITE_URL}/address/${prov.toLowerCase()}/${city}/${slug}`;
  const ctx = publicContext(pub.location);
  // Sibling links inside the /address tree. The city hub is the way IN; these give the
  // tree internal depth, so a crawler that reaches one address page reaches its
  // neighbours instead of dead-ending. Public fields only — see SoldAddressLinks.
  // NOT streamed: this is the crawl path, and it belongs in the first HTML flush.
  // Peer facts are read in parallel with the nearby links: one memoized row read on a small
  // precomputed table, so the first flush waits on whichever is slower, not on both.
  const [nearbySold, peer] = await Promise.all([
    pub.location
      ? getRecentSoldPublicNearPoint(pub.location[0], pub.location[1], NEARBY_SOLD_KM, pub.id, NEARBY_SOLD_MAX)
      : Promise.resolve([]),
    loadPeerFacts(pub, isConsumer),
  ]);

  // PUBLIC structured data — postal address only, NO sale information.
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Residence",
        name: pub.address,
        address: { "@type": "PostalAddress", streetAddress: pub.address, addressLocality: cityName, addressRegion: provLabel, addressCountry: "CA" },
      },
      {
        "@type": "BreadcrumbList",
        // City row only when a real hub backs it — never point crawlers at the
        // map-terminal fallback (a query URL).
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Properties", item: `${SITE_URL}/properties` },
          ...(cityIsHub ? [{ "@type": "ListItem", position: 3, name: `${cityName}, ${provLabel}`, item: `${SITE_URL}${cityHref}` }] : []),
          { "@type": "ListItem", position: cityIsHub ? 4 : 3, name: pub.address, item: canonical },
        ],
      },
    ],
  };

  return (
    <main className="min-h-app bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <div className="mx-auto max-w-[900px] px-4 py-8">
        <nav className="mb-4 text-sm text-muted-foreground">
          <Link href="/properties" className="hover:text-cyan-600 dark:hover:text-cyan-400">Properties</Link>
          <span className="mx-2">/</span>
          <Link href={cityHref} className="hover:text-cyan-600 dark:hover:text-cyan-400">{cityName}</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">{pub.address}</span>
        </nav>

        <header className="mb-6">
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">{pub.address}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusBadge kind={pub.dealKind} />
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4" />
              {[pub.cityRegion, cityName, provLabel].filter(Boolean).join(", ")}
            </p>
          </div>
        </header>

        {/* Track this home. A home that sold, leased or came off the market recently lands
            HERE rather than on the profile page, which held the only track control — so these
            visitors, often the ones waiting for exactly this home to come back, had no way to
            be told. The feed's own city ("Toronto C01") is what the nightly matcher compares,
            so it is passed as-is. Address and city are public record; nothing VOW is sent. */}
        <section id="track" className="mb-6 scroll-mt-6">
          <TrackAddressCard
            address={pub.address}
            city={pub.city || cityName}
            postal={null}
            lat={pub.location?.[0] ?? null}
            lng={pub.location?.[1] ?? null}
          />
        </section>

        {/* Seller offer (2026-11). This keyed page is where a homeowner lands when their home
            has a past sale on record, so the offer must be here too, not only on the profile
            view. Not on a lease record (that reader is a tenant). Address only; nothing VOW. */}
        {/* Home report (2026-11): the history beyond our ~2 years, and more, as a written
            report. For every record kind, including leases (a renter may become a buyer). */}
        <section className="mb-6">
          <HomeReportCard address={[pub.address, cityName].filter(Boolean).join(", ")} />
        </section>

        {pub.dealKind !== "leased" && (
          <section className="mb-6">
            <SellingPlanCard address={[pub.address, cityName].filter(Boolean).join(", ")} />
          </section>
        )}

        {isConsumer ? (
          /* Signed-in consumer → VOW Listing Information + real gallery. */
          <GatedSection soldKey={pub.id} />
        ) : (
          /* Anonymous → locked teaser (structure only, no VOW values) + free sign-up push.
             No price and no photo URL is fetched or rendered on this path. */
          <AnonLocked hasPhoto={pub.hasPhoto} dealKind={pub.dealKind} />
        )}

        {/* Homes like this one — sold-market aggregates for the peer group (consumer) or the
            community by home type (anonymous; no row marked as this home's). In the first
            flush: this is the page's main unique content for crawlers. */}
        <PeerFactsSection
          group={peer.group}
          community={peer.community}
          communityName={pub.cityRegion || ""}
          citySlug={studyCitySlugForFeedCity(pub.city)}
          canonical={canonical}
          isConsumer={isConsumer}
        />

        {/* Area insights — local market snapshot + nearby homes for sale/rent, so a visitor
            who hit an off-market home has somewhere to continue. Streamed (its Typesense +
            region-metrics fetches never block the address/sale-history above). Needs geo. */}
        {pub.location && (
          <Suspense fallback={null}>
            <AreaInsights
              lat={pub.location[0]}
              lng={pub.location[1]}
              city={pub.city}
              cityName={cityName}
              cityRegion={pub.cityRegion || null}
              cityHref={cityHref}
              isConsumer={isConsumer}
            />
          </Suspense>
        )}

        {/* PUBLIC neighbourhood context — EQAO schools + Overture walkability. Never VOW. */}
        {ctx && (ctx.bestElem || ctx.bestSec || ctx.groceryKm !== null) && (
          <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(ctx.bestElem || ctx.bestSec) && (
              <div className="rounded-lg border border-border bg-card/40 p-4">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
                  <GraduationCap className="h-4 w-4 text-emerald-700 dark:text-emerald-400" /> Nearby schools
                </h3>
                <p className="text-sm text-muted-foreground">
                  {ctx.bestElem ? `Best elementary ${ctx.bestElem.toFixed(1)}/10` : ""}
                  {ctx.bestElem && ctx.bestSec ? " · " : ""}
                  {ctx.bestSec ? `Best secondary ${ctx.bestSec.toFixed(1)}/10` : ""}
                </p>
              </div>
            )}
            {ctx.groceryKm !== null && (
              <div className="rounded-lg border border-border bg-card/40 p-4">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Footprints className="h-4 w-4 text-sky-700 dark:text-sky-400" /> Walkability
                </h3>
                <p className="text-sm text-muted-foreground">
                  Nearest grocery {ctx.groceryKm < 1 ? `${Math.max(50, Math.round((ctx.groceryKm * 1000) / 50) * 50)} m` : `${ctx.groceryKm.toFixed(1)} km`} away
                  {ctx.groceryName ? ` (${ctx.groceryName})` : ""}.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Public exploration links (internal-link value + crawl path). Hub-derived
            pills hide when no real hub backs this city name; the first pill then
            points at the map terminal instead of a dead shell. */}
        <section className="mb-8 flex flex-wrap gap-2">
          <Link href={cityHref} className="rounded-full border border-border bg-card/40 px-3 py-1.5 text-sm text-foreground hover:border-cyan-500/40 hover:text-cyan-600 dark:hover:text-cyan-300">
            Homes for sale {cityIsHub ? `in ${cityName}` : "near this home"} →
          </Link>
          {cityIsHub && (
            <>
              <Link href={`/family/${cityHubSlug(pub.city) || city}/top-rated-schools`} className="rounded-full border border-border bg-card/40 px-3 py-1.5 text-sm text-foreground hover:border-cyan-500/40 hover:text-cyan-600 dark:hover:text-cyan-300">
                Top-rated schools in {cityName} →
              </Link>
              <Link href={`/lifestyle/${cityHubSlug(pub.city) || city}/most-walkable`} className="rounded-full border border-border bg-card/40 px-3 py-1.5 text-sm text-foreground hover:border-cyan-500/40 hover:text-cyan-600 dark:hover:text-cyan-300">
                Most walkable homes in {cityName} →
              </Link>
            </>
          )}
        </section>

        {/* The city's data pages (market, sold prices, price change, ...). Address pages are
            the most-crawled pages on the site; these links are how crawlers reach /data. */}
        <CityTopicLinks citySlug={studyCitySlugForFeedCity(pub.city) ?? ""} showCityHub={false} className="mb-8" />

        <SoldAddressLinks
          items={nearbySold}
          heading="Recently sold near this home"
          headingId="nearby-sold-heading"
          blurb={`Other ${cityName} addresses with a sale record within ${NEARBY_SOLD_KM} km.`}
        />

        <div className="mt-8">
          <ListingComplianceNotice />
        </div>
      </div>
    </main>
  );
}
