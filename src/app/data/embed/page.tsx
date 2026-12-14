/**
 * /data/embed — every embeddable city chart, with its copy-paste HTML. This is the page
 * the partner outreach emails (brokers, agents, lawyers with a blog) link to.
 *
 * Each chart is a PNG served from /embed/chart/{metric}/{city}.png that redraws itself
 * when the data refreshes; the snippet carries a normal <a href> to the city page in the
 * host page's own HTML (src/lib/embed/snippet.ts explains why not an iframe). The charts
 * and their sample floors are exactly those of the city pages (src/lib/embed/chartModels.ts).
 *
 * Board-backed: hourly revalidate, like the housing-market pages.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { ImageIcon } from "lucide-react";
import ChartEmbed from "@/components/data/ChartEmbed";
import ListingComplianceNotice from "@/components/legal/ListingComplianceNotice";
import { HeaderCard } from "@/components/dataPage/parts";
import { loadAllEmbedCharts } from "@/lib/embed/chartData";
import { EMBED_HEIGHT, EMBED_LANDING_PATH, EMBED_METRIC_DEFS, EMBED_WIDTH, SITE_URL, embedImagePath } from "@/lib/embed/charts";
import { chartSnippet } from "@/lib/embed/snippet";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { metaDescription } from "@/lib/seo/metaDescription";

export const revalidate = 3600;

const TITLE = "Free Ontario Housing Charts for Your Website | PureProperty";
const DESCRIPTION =
  "Free charts of median sale prices, days on market and the busiest months to sell for 30+ Ontario cities. " +
  "Copy the HTML into your blog; each chart updates itself from MLS® sales.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: metaDescription(DESCRIPTION),
  alternates: { canonical: `${SITE_URL}${EMBED_LANDING_PATH}` },
  openGraph: {
    title: TITLE,
    description: metaDescription(DESCRIPTION),
    url: `${SITE_URL}${EMBED_LANDING_PATH}`,
    siteName: "PureProperty",
    type: "website",
    images: [ogImageUrl({ eyebrow: "Embed", title: "Free Ontario housing charts", subtitle: "Copy one snippet. The chart updates itself." })],
  },
};

async function loadSafe() {
  try {
    return await loadAllEmbedCharts();
  } catch (err) {
    console.error("[data/embed] board read failed:", err);
    return null;
  }
}

export default async function EmbedLandingPage() {
  const cities = (await loadSafe())?.filter((c) => c.charts.length > 0) ?? null;
  const total = cities?.reduce((n, c) => n + c.charts.length, 0) ?? 0;

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Data", item: `${SITE_URL}/data` },
      { "@type": "ListItem", position: 3, name: "Embeddable charts", item: `${SITE_URL}${EMBED_LANDING_PATH}` },
    ],
  };

  return (
    <main className="min-h-app bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />
      <div className="mx-auto max-w-4xl px-4 py-8">
        <nav className="mb-5 text-sm text-muted-foreground">
          <Link href="/data" className="hover:text-foreground">Data</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">Embeddable charts</span>
        </nav>

        <HeaderCard
          Icon={ImageIcon}
          eyebrow="Embed · Free"
          title="Free Ontario housing charts for your website"
          lede={
            <>
              <p>
                Yes, you can put a live chart of your city&apos;s housing market on your blog, free. Copy the HTML under
                a chart and paste it into your page. The chart updates itself when the data refreshes, so a post you
                publish today still shows current numbers next month.
              </p>
              <p className="mt-2 text-sm">
                Median sale price by month, days to sell against other cities, and homes sold by calendar month — from
                MLS® sales, for each city below.
              </p>
            </>
          }
          hero={cities ? `${total}` : null}
          heroSub={cities ? `charts in ${cities.length} cities` : undefined}
        />

        <section className="mt-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6" aria-labelledby="terms">
          <h2 id="terms" className="text-lg font-semibold">Terms</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
            <li>Free on any site, commercial sites included. No account and no sign-up.</li>
            <li>Keep the source link under the chart, and do not edit the image.</li>
            <li>
              The figures are medians and counts of MLS® sales. They are deemed reliable but not guaranteed.{" "}
              <Link href="/data/methodology" className="underline hover:text-foreground">How we build them</Link>.
            </li>
            <li>
              Need a chart that is not here? <Link href="/data/for-journalists" className="underline hover:text-foreground">Ask the data desk</Link>.
            </li>
          </ul>
        </section>

        {!cities ? (
          <p className="mt-8 text-muted-foreground">The charts are not available right now. Please try again later.</p>
        ) : (
          <section className="mt-8" aria-labelledby="cities">
            <h2 id="cities" className="text-lg font-semibold">Charts by city</h2>
            <p className="mt-1 text-sm text-muted-foreground">Open a city to see its charts and copy the HTML.</p>
            <div className="mt-4 space-y-2">
              {cities.map(({ city, slug, charts }) => (
                <details key={slug} id={slug} className="group rounded-xl border border-border bg-card/40 p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    {city} <span className="font-normal text-muted-foreground">· {charts.length} {charts.length === 1 ? "chart" : "charts"}</span>
                  </summary>
                  <div className="mt-4 space-y-8">
                    {charts.map((m) => {
                      const def = EMBED_METRIC_DEFS[m.metric];
                      return (
                        <div key={m.metric}>
                          <h3 className="text-sm font-semibold">{def.name}</h3>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {m.period}. From{" "}
                            <Link href={def.pagePath(slug)} className="underline hover:text-foreground">
                              {def.linkText(city).replace(/ — PureProperty\.ca$/, "")}
                            </Link>
                            .
                          </p>
                          {/* eslint-disable-next-line @next/next/no-img-element -- the PNG is the product; the optimizer is off site-wide */}
                          <img
                            src={embedImagePath(m.metric, slug)}
                            alt={def.alt(city, m.period)}
                            width={EMBED_WIDTH}
                            height={EMBED_HEIGHT}
                            loading="lazy"
                            className="mt-2 h-auto w-full max-w-2xl rounded-md border border-border bg-white"
                          />
                          <ChartEmbed snippet={chartSnippet(m.metric, city, slug, m.period)} label="Embed code" defaultOpen terms={false} />
                        </div>
                      );
                    })}
                  </div>
                </details>
              ))}
            </div>
          </section>
        )}

        <div className="mx-auto mt-10 max-w-3xl">
          <ListingComplianceNotice />
        </div>
      </div>
    </main>
  );
}
