/**
 * /wahi-alternative — for people who used Wahi or Houseful to search homes in Ontario. Both
 * portals wound down in November 2026. The page says what happened (with sources), how to
 * rebuild a search here, and what PureProperty does NOT do.
 *
 * Rules for edits: facts about the two companies stay neutral and sourced (voice.md §7: never
 * disparage a named party). We hold none of their data, so never imply an import or transfer.
 * Static text: no nightly data, so no lastmod in the sitemap.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Bell, GraduationCap, History, Map as MapIcon, Share2, Signpost } from "lucide-react";
import { HeaderCard, LinkCard, PriceOpinionCard } from "@/components/dataPage/parts";
import HubFaq, { type Faq } from "@/components/seo/HubFaq";
import { metaDescription } from "@/lib/seo/metaDescription";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
const PATH = "/wahi-alternative";
const CHECKED = "December 23, 2026";

const TITLE = "Wahi Alternative for Ontario: Search Homes and Sold Prices";
const DESCRIPTION =
  "Wahi's home search closed on November 13, 2026, and Houseful is winding down. How to rebuild your search in Ontario: map, sold prices, schools and email alerts.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${TITLE} | PureProperty`,
  description: metaDescription(DESCRIPTION),
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: TITLE, description: metaDescription(DESCRIPTION), url: `${SITE_URL}${PATH}`, siteName: "PureProperty", type: "website" },
};

const STEPS = [
  {
    title: "Write down the homes you remember",
    text: "The street name is enough. We have no copy of your Wahi or Houseful account, so a saved list has to be rebuilt by hand.",
  },
  {
    title: "Find each home and save it",
    text: "Search the address on the map and press the heart. If the home has sold, a free account shows the sale price.",
  },
  {
    title: "Save your area",
    text: "Add the city or neighbourhood you follow. New listings there come to you by email, and you can stop them from any email.",
  },
];

const FAQS: Faq[] = [
  {
    q: "Is Wahi shut down?",
    a: "Wahi's home search is closed. Since November 13, 2026, wahi.com sends visitors to Johnston & Daniel, a brokerage affiliated with Royal LePage. Real Estate Magazine reported that the Wahi team moved to RPS Real Property Solutions.",
  },
  {
    q: "Is Houseful shut down?",
    a: `Houseful, which RBC owns, is winding down. On ${CHECKED}, houseful.ca showed only a notice and no home search. The notice gives no closing date and lists hello@houseful.ca for questions.`,
  },
  {
    q: "Can PureProperty bring back my saved homes from Wahi?",
    a: "No. PureProperty has no connection to Wahi or Houseful and holds none of their account data. You can search each address here and save it again.",
  },
  {
    q: "Does PureProperty show sold prices?",
    a: "Yes, for Ontario homes, with a free account. MLS® rules require the sign-in. Our sale records cover about the last two years, so an older sale may not appear.",
  },
  {
    q: "Does PureProperty cover homes outside Ontario?",
    a: "No. PureProperty covers Ontario only.",
  },
  {
    q: "Is PureProperty free?",
    a: "Yes. The search, the sold prices and the alerts are free. PureProperty is operated by a licensed Ontario REALTOR®, who earns a commission when a client buys or sells a home.",
  },
];

export default function WahiAlternativePage() {
  return (
    <main className="min-h-app bg-background text-foreground">
      <div className="mx-auto max-w-4xl px-4 py-8">
        <nav className="mb-5 text-sm text-muted-foreground">
          <Link href="/" className="hover:text-foreground">Home</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">Wahi alternative</span>
        </nav>

        <HeaderCard
          Icon={Signpost}
          eyebrow="For Wahi and Houseful users"
          title="Used Wahi? Rebuild your Ontario home search here"
          lede={
            <p>
              Wahi&apos;s home search closed on November 13, 2026, and Houseful is winding down. PureProperty shows Ontario homes for
              sale, sold prices, school ratings and price history on one map. It is free.
            </p>
          }
          hero={null}
        />

        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/properties"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
          >
            Search homes on the map
          </Link>
          <Link
            href="/login?next=%2Fdashboard"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border bg-card px-5 py-2.5 text-sm font-semibold transition-colors hover:border-teal-600/50"
          >
            Create a free account
          </Link>
        </div>

        <section className="mt-10">
          <h2 className="text-xl font-bold">Rebuild your search in three steps</h2>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-border bg-card/60 p-4">
                <p className="text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">{i + 1}</p>
                <p className="mt-1 font-semibold">{s.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-bold">What you used, and where it is here</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <LinkCard href="/properties" Icon={MapIcon} title="Homes for sale" text="Search Ontario by map, draw your own area, or filter by commute time." />
            <LinkCard href="/data/sold-prices" Icon={History} title="Sold prices" text="Median sold prices by city and neighbourhood. A free account shows the sale price of single homes." />
            <LinkCard href="/data/school-catchment-prices" Icon={GraduationCap} title="Schools" text="Filter the map by school and rating, or compare prices inside and outside a catchment." />
            <LinkCard href="/login?next=%2Fdashboard" Icon={Bell} title="Alerts" text="Save an area and get its new listings by email." />
            <LinkCard href="/login?next=%2Fdashboard" Icon={Share2} title="Searching with someone" text="Invite up to 3 people from your dashboard. You each see the homes the others save. You can also send homes as one link, with no account needed." />
            <PriceOpinionCard citySlug={null} />
          </div>
        </section>

        <HubFaq faqs={FAQS} heading="Questions from Wahi and Houseful users" />

        <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
          Checked {CHECKED}. Sources:{" "}
          <a href="https://realestatemagazine.ca/two-major-canadian-real-estate-search-portals-wind-down/" className="underline hover:text-foreground">
            Real Estate Magazine, November 13, 2026
          </a>
          ,{" "}
          <a href="https://johnstonanddaniel.com/ca/en/?redirect_source=wahi" className="underline hover:text-foreground">Johnston &amp; Daniel</a> and{" "}
          <a href="https://houseful.ca/" className="underline hover:text-foreground">Houseful</a>. PureProperty is not affiliated with Wahi,
          Houseful, RBC or Johnston &amp; Daniel. Brokerage details are on the{" "}
          <Link href="/operated-by" className="underline hover:text-foreground">operator page</Link>.
        </p>
      </div>
    </main>
  );
}
