/**
 * /data/how-much-house-can-i-afford — "How much house can I afford in Ontario?" The calculator
 * with a city picker, and every covered city ranked by the household income its median home
 * needs. City pages at /data/how-much-house-can-i-afford/{city}.
 *
 * Static from data/affordability.json, data/sold-prices.json and data/property-tax.json
 * (monthly); the rate seed is market_rates (24h cache). Aggregate figures only.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Wallet } from "lucide-react";
import HubFaq from "@/components/seo/HubFaq";
import { CiteBox, HeaderCard } from "@/components/dataPage/parts";
import ListingComplianceNotice from "@/components/legal/ListingComplianceNotice";
import AffordabilityCalculator from "@/components/data/AffordabilityCalculator";
import { AFFORD_SOURCE_LINE, affordabilityPath, calcCity, getAffordData, money, rankedByIncome, rateLabel } from "@/lib/data/affordability";
import { getCurrentMortgageRate } from "@/lib/finance/getMortgageRate";
import { titleYear } from "@/lib/seo/titleYear";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { metaDescription } from "@/lib/seo/metaDescription";
import { DATA_PUBLISHER } from "@/lib/seo/publisher";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
export const revalidate = 3600;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const windowLabel = (from: string, to: string) => {
  const t = new Date(`${to}T12:00:00Z`);
  t.setUTCMonth(t.getUTCMonth() - 1);
  return `${MONTHS[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)} to ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
};

async function load() {
  const rate = await getCurrentMortgageRate();
  const file = getAffordData();
  const ranked = rankedByIncome(file, rate.ratePct);
  const year = titleYear();
  const title = `How Much House Can I Afford in Ontario? ${year} Income Needed in ${ranked.length} Cities`;
  const low = ranked[0];
  const high = ranked[ranked.length - 1];
  const toronto = ranked.find((r) => r.slug === "toronto");
  const summary =
    `The household income needed to buy the median home ranges from ${money(low.income)} in ${low.city} to ${money(high.income)} in ${high.city}` +
    (toronto ? `; Toronto needs ${money(toronto.income)}` : "") +
    `, with the minimum down payment and a ${rate.ratePct.toFixed(2)}% 5-year fixed rate. Type your income and savings to see your own price.`;
  return { rate, file, ranked, title, summary, window: windowLabel(file.from, file.to) };
}

export async function generateMetadata(): Promise<Metadata> {
  const { title, summary } = await load();
  const canonical = `${SITE_URL}${affordabilityPath()}`;
  return {
    metadataBase: new URL(SITE_URL),
    title: `${title} | PureProperty`,
    description: metaDescription(summary),
    alternates: { canonical },
    openGraph: {
      title,
      description: metaDescription(summary),
      url: canonical,
      siteName: "PureProperty",
      type: "article",
      images: [ogImageUrl({ eyebrow: "Affordability", title: "How much house can I afford?", subtitle: "Income needed in each Ontario city." })],
    },
  };
}

export default async function AffordHubPage() {
  const { rate, file, ranked, title, summary, window } = await load();
  const canonical = `${SITE_URL}${affordabilityPath()}`;
  const max = Math.max(...ranked.map((r) => r.income));
  const citation = `PureProperty, "${title}", ${window}, ${canonical.replace(/^https?:\/\/(www\.)?/, "")}`;
  const rateText = `${rate.ratePct.toFixed(2)}%`;
  const faqs = [
    {
      q: "How much income do I need to buy a house in Ontario?",
      a: `It depends on the city. To buy the median home with the minimum down payment at a ${rateText} rate, a household needs about ${money(ranked[0].income)} in ${ranked[0].city} and ${money(ranked[ranked.length - 1].income)} in ${ranked[ranked.length - 1].city}. The table on this page gives every city.`,
    },
    {
      q: "How do lenders decide how much I can borrow?",
      a: "They test the payment at the higher of your rate plus 2% and 5.25% (the stress test). The mortgage payment, property tax, heat and half of any condo fee must stay under 39% of gross income, and under 44% with your other debts added.",
    },
    {
      q: "How much do I need for a down payment in Ontario?",
      a: "5% of the price up to $500,000, 10% of the part from $500,000 to $1.5 million, and 20% of the whole price at $1.5 million or more. You also need cash for the land transfer tax, legal fees and title insurance.",
    },
    {
      q: "Does a first-time buyer get more?",
      a: "Yes. A first-time buyer gets up to $4,000 back on the Ontario land transfer tax (and up to $4,475 on Toronto's), and an insured mortgage can run 30 years instead of 25, which lowers the payment. Tick the first-time buyer box in the calculator.",
    },
  ];

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Data", item: `${SITE_URL}/data` },
      { "@type": "ListItem", position: 3, name: "How much house can I afford?", item: canonical },
    ],
  };
  const dataset = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: title,
    description: summary,
    url: canonical,
    dateModified: file.generatedAt,
    isAccessibleForFree: true,
    creator: DATA_PUBLISHER,
    publisher: DATA_PUBLISHER,
    spatialCoverage: { "@type": "Place", name: "Ontario, Canada" },
    temporalCoverage: `${file.from}/${file.to}`,
    measurementTechnique: AFFORD_SOURCE_LINE,
    variableMeasured: ranked.map((r) => ({ "@type": "PropertyValue", name: `Household income needed for the median home, ${r.city}`, value: r.income, unitText: "CAD" })),
  };

  return (
    <main className="min-h-app bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dataset) }} />
      <div className="mx-auto max-w-4xl px-4 py-8">
        <nav className="mb-5 text-sm text-muted-foreground">
          <Link href="/data" className="hover:text-foreground">Data</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">How much house can I afford?</span>
        </nav>

        <HeaderCard
          Icon={Wallet}
          eyebrow="Affordability · Ontario"
          title={title}
          lede={
            <>
              <p>{summary}</p>
              <p className="mt-2 text-sm">Sales {window} · MLS® sold records, refreshed monthly · rate {rateText}</p>
            </>
          }
          hero={null}
        />

        <AffordabilityCalculator
          cities={file.cities.map((c) => calcCity(c, false))}
          initialSlug="toronto"
          edges={file.edges}
          salesWindow={window}
          ratePct={rate.ratePct}
          rateLabel={rateLabel(rate.asOf)}
        />

        <section className="mt-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6" aria-labelledby="rank">
          <h2 id="rank" className="text-lg font-semibold">Income needed for the median home, by city</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Median sold price of all home types, {window}. Minimum down payment, {rateText} 5-year fixed, no other debts. Lowest first.
          </p>
          <ul className="mt-5 space-y-2">
            {ranked.map((r) => {
              const w = (r.income / max) * 100;
              return (
                <li key={r.slug} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
                  <Link href={affordabilityPath(r.slug)} className="truncate text-sm underline-offset-4 hover:underline">
                    {r.city}
                  </Link>
                  <div className="relative h-4" aria-hidden="true">
                    <div className="absolute inset-y-0 left-0 rounded-r-[4px] bg-teal-600/70" style={{ width: `${Math.max(1.5, w)}%` }} />
                  </div>
                  <span className="text-right text-xs tabular-nums">
                    <span className="font-semibold">{money(r.income)}</span> <span className="hidden text-muted-foreground sm:inline">· {money(r.median)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Income needed · median price.</p>
        </section>

        <div className="mx-auto max-w-3xl">
          <div className="mt-8">
            <HubFaq faqs={faqs} heading="Affording a home in Ontario: common questions" />
          </div>
          <CiteBox citation={citation} />
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{AFFORD_SOURCE_LINE}</p>
          <div className="mt-8">
            <ListingComplianceNotice />
          </div>
        </div>
      </div>
    </main>
  );
}
