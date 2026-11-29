/**
 * /data/how-much-house-can-i-afford/{city} — "How much house can I afford in {city}?" The
 * income and savings the median home of each type needs (static, for readers and answer
 * engines), then the calculator: the buyer's own maximum price and how many homes in the city
 * sold at or under it (src/lib/data/affordability.ts, src/lib/finance/maxPrice.ts).
 *
 * Static from data/affordability.json + data/property-tax.json (monthly); the rate seed is
 * market_rates (24h cache). Aggregate counts only. Unknown slugs 404.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Wallet } from "lucide-react";
import HubFaq from "@/components/seo/HubFaq";
import { CiteBox, HeaderCard } from "@/components/dataPage/parts";
import CityTopicLinks from "@/components/seo/CityTopicLinks";
import ListingComplianceNotice from "@/components/legal/ListingComplianceNotice";
import AffordabilityCalculator from "@/components/data/AffordabilityCalculator";
import {
  AFFORD_SOURCE_LINE,
  TYPE_NAME,
  affordCityBySlug,
  affordabilityPath,
  buildAffordFacts,
  calcCity,
  getAffordData,
  money,
  rateLabel,
} from "@/lib/data/affordability";
import { getCurrentMortgageRate } from "@/lib/finance/getMortgageRate";
import { titleYear } from "@/lib/seo/titleYear";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { metaDescription } from "@/lib/seo/metaDescription";
import { DATA_PUBLISHER } from "@/lib/seo/publisher";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return getAffordData().cities.map((c) => ({ city: c.slug }));
}

async function load(slug: string) {
  const c = affordCityBySlug(slug);
  if (!c) return null;
  const rate = await getCurrentMortgageRate();
  return { c, rate, facts: buildAffordFacts(c, getAffordData(), rate.ratePct, titleYear()) };
}

export async function generateMetadata({ params }: { params: Promise<{ city: string }> }): Promise<Metadata> {
  const { city: slug } = await params;
  const loaded = await load(slug);
  if (!loaded) return {};
  const { c, facts } = loaded;
  const canonical = `${SITE_URL}${affordabilityPath(c.slug)}`;
  return {
    metadataBase: new URL(SITE_URL),
    title: `${facts.title} | PureProperty`,
    description: metaDescription(facts.summary),
    alternates: { canonical },
    openGraph: {
      title: facts.title,
      description: metaDescription(facts.summary),
      url: canonical,
      siteName: "PureProperty",
      type: "article",
      images: [ogImageUrl({ eyebrow: "Affordability", title: `How much house can I afford in ${c.city}?`, subtitle: "Income and savings needed, from real sold prices." })],
    },
  };
}

export default async function AffordCityPage({ params }: { params: Promise<{ city: string }> }) {
  const { city: slug } = await params;
  const loaded = await load(slug);
  if (!loaded) notFound();
  const { c, rate, facts } = loaded;
  const file = getAffordData();
  const canonical = `${SITE_URL}${affordabilityPath(c.slug)}`;
  const others = file.cities.filter((x) => x.slug !== c.slug);
  const citation = `PureProperty, "${facts.title}", ${facts.window}, ${canonical.replace(/^https?:\/\/(www\.)?/, "")}`;
  const rateText = `${rate.ratePct.toFixed(2)}%`;

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Data", item: `${SITE_URL}/data` },
      { "@type": "ListItem", position: 3, name: "How much house can I afford?", item: `${SITE_URL}${affordabilityPath()}` },
      { "@type": "ListItem", position: 4, name: c.city, item: canonical },
    ],
  };
  const dataset = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: facts.title,
    description: facts.summary,
    url: canonical,
    dateModified: file.generatedAt,
    isAccessibleForFree: true,
    creator: DATA_PUBLISHER,
    publisher: DATA_PUBLISHER,
    spatialCoverage: { "@type": "Place", name: `${c.city}, Ontario, Canada` },
    temporalCoverage: `${file.from}/${file.to}`,
    measurementTechnique: AFFORD_SOURCE_LINE,
    variableMeasured: facts.types.flatMap((t) => [
      { "@type": "PropertyValue", name: `Median sold price, ${TYPE_NAME[t.type]}`, value: t.median, unitText: "CAD" },
      { "@type": "PropertyValue", name: `Household income needed, ${TYPE_NAME[t.type]}`, value: t.income, unitText: "CAD" },
    ]),
  };

  return (
    <main className="min-h-app bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dataset) }} />
      <div className="mx-auto max-w-4xl px-4 py-8">
        <nav className="mb-5 text-sm text-muted-foreground">
          <Link href="/data" className="hover:text-foreground">Data</Link>
          <span className="mx-2">/</span>
          <Link href={affordabilityPath()} className="hover:text-foreground">How much house can I afford?</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">{c.city}</span>
        </nav>

        <HeaderCard
          Icon={Wallet}
          eyebrow={`Affordability · ${c.city}`}
          title={facts.title}
          lede={
            <>
              <p>{facts.summary}</p>
              <p className="mt-2 text-sm">
                Sales {facts.window} · MLS® sold records, refreshed monthly · rate {rateText}
              </p>
            </>
          }
          hero={facts.medianNeed ? money(facts.medianNeed.income) : null}
          heroSub="household income for the median home"
          heroExtra={facts.medianNeed ? <p className="text-sm text-muted-foreground">median price <span className="font-semibold text-foreground">{money(facts.medianNeed.median)}</span></p> : undefined}
        />

        <AffordabilityCalculator
          cities={[calcCity(c, true)]}
          initialSlug={c.slug}
          edges={file.edges}
          salesWindow={facts.window}
          ratePct={rate.ratePct}
          rateLabel={rateLabel(rate.asOf)}
        />

        {facts.types.length > 0 && (
          <section className="mt-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6" aria-labelledby="needs">
            <h2 id="needs" className="text-lg font-semibold">What the median home in {c.city} needs</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              With the minimum down payment, a {rateText} 5-year fixed rate and no other debts. Savings cover the down payment and the closing costs.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[20rem] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Home type</th>
                    <th className="py-2 pr-3 text-right font-medium">Median price</th>
                    <th className="py-2 pr-3 text-right font-medium">Income needed</th>
                    <th className="py-2 text-right font-medium">Savings needed</th>
                  </tr>
                </thead>
                <tbody>
                  {facts.types.map((t) => (
                    <tr key={t.type} className="border-b border-border/60">
                      <td className="py-2 pr-3">{TYPE_NAME[t.type][0].toUpperCase() + TYPE_NAME[t.type].slice(1)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{money(t.median)}</td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums">{money(t.income)}</td>
                      <td className="py-2 text-right tabular-nums">{money(t.savings)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-5 space-y-2 text-sm leading-relaxed">
              {facts.shares.map((s) => (
                <li key={s.price} className="flex gap-2">
                  <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600 dark:bg-teal-400" />
                  <span>
                    {s.pct}% of the homes that sold in {c.city} ({s.n.toLocaleString("en-CA")} of {c.sales.toLocaleString("en-CA")}) sold for {money(s.price)} or less.
                  </span>
                </li>
              ))}
              {facts.rank && (
                <li className="flex gap-2">
                  <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600 dark:bg-teal-400" />
                  <span>
                    {c.city} is number {facts.rank.position} of {facts.rank.of} Ontario cities for the income its median home needs (1 = lowest).{" "}
                    <Link href={affordabilityPath()} className="underline">See all cities</Link>.
                  </span>
                </li>
              )}
            </ul>
          </section>
        )}

        <div className="mx-auto max-w-3xl">
          <section className="mt-10" aria-labelledby="how">
            <h2 id="how" className="text-lg font-semibold">How we calculate it</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              The calculator finds the highest price at which a lender&apos;s two limits still hold: the mortgage payment at the stress-test rate, plus property tax, $100 a month
              of heat and half of any condo fee, stays under 39% of income (44% with other debts), and your savings cover the legal minimum down payment and the closing costs.
              Property tax is {c.city}&apos;s median tax per $100,000 of sale price, from the tax bills on sold listings. The counts are homes that sold through the MLS® in {c.city} from{" "}
              {facts.window}, at or under each $25,000 step.
            </p>
          </section>

          <div className="mt-8">
            <HubFaq faqs={facts.faqs} heading={`Buying in ${c.city}: common questions`} />
          </div>

          <CiteBox citation={citation} />
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{AFFORD_SOURCE_LINE}</p>

          <CityTopicLinks citySlug={c.slug} current="affordability" />
          <section className="mt-8">
            <h2 className="text-sm font-semibold text-muted-foreground">Other cities</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {others.map((x) => (
                <Link
                  key={x.slug}
                  href={affordabilityPath(x.slug)}
                  className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                >
                  {x.city}
                </Link>
              ))}
            </div>
          </section>
          <div className="mt-8">
            <ListingComplianceNotice />
          </div>
        </div>
      </div>
    </main>
  );
}
