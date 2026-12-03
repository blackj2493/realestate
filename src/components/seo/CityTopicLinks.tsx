/**
 * "More about {city}" — links from any city-level page to that city's four question pages
 * (and its homes-for-sale hub). Renders nothing for a city outside the covered set. Plain
 * server-rendered links, so crawlers that do not run JavaScript follow them.
 */
import Link from "next/link";
import { BOARD_ONLY_TOPICS, CITY_TOPICS, topicCity, type CityTopic } from "@/lib/seo/cityTopics";
import { basementCityBySlug } from "@/lib/data/basementValue";
import { priceChangeAreaBySlug } from "@/lib/data/priceChange";
import { condoAreaBySlug } from "@/lib/data/condoPrices";
import { lttCityBySlug } from "@/lib/data/landTransferTaxPages";
import { taxAreaBySlug } from "@/lib/data/propertyTax";
import { schoolCityBySlug } from "@/lib/data/schoolPrices";
import { soldCityBySlug } from "@/lib/data/soldPrices";
import { bestTimeCityBySlug } from "@/lib/data/bestTimeToSell";
import { cityMarketBySlug } from "@/lib/data/cityMarkets";
import { affordCityBySlug } from "@/lib/data/affordability";

export default function CityTopicLinks({
  citySlug,
  current,
  showCityHub = true,
  className = "mt-8",
  foldOnPhone = false,
}: {
  citySlug: string;
  /** The page the reader is on; its link is left out. */
  current?: CityTopic;
  /** Also link /property/on/{slug} (off on the city hub itself). */
  showCityHub?: boolean;
  className?: string;
  /** Below lg: one closed row that opens the list (the listing page, where ~18 links
   *  filled a phone screen). The links stay in the HTML; a peer checkbox, no JS. */
  foldOnPhone?: boolean;
}) {
  const c = topicCity(citySlug);
  if (!c) return null;
  // The extra study cities have no live board pages (power of sale, not selling, ...); their
  // market, days-on-market, good-time-to-buy, rent-vs-buy and home-value pages read data/city-markets.json.
  // The basement study publishes a city only when it has enough sales in each group, so its
  // link follows the data file rather than the city list (a dropped city would 404).
  const links = CITY_TOPICS.filter((t) => t.id !== current && (c.board || !BOARD_ONLY_TOPICS.has(t.id)) && (!["market", "days-on-market", "good-time-to-buy", "rent-vs-buy", "home-value"].includes(t.id) || c.board || cityMarketBySlug(c.slug)) && (t.id !== "basement-value" || basementCityBySlug(c.slug)?.modelA) && (t.id !== "price-change" || priceChangeAreaBySlug(c.slug)?.all) && (t.id !== "condo-prices" || condoAreaBySlug(c.slug)) && (t.id !== "land-transfer-tax" || lttCityBySlug(c.slug)) && (t.id !== "property-tax" || taxAreaBySlug(c.slug)) && (t.id !== "school-catchment-prices" || schoolCityBySlug(c.slug)) && (t.id !== "sold-prices" || soldCityBySlug(c.slug)) && (t.id !== "best-time-to-sell" || bestTimeCityBySlug(c.slug)) && (t.id !== "affordability" || affordCityBySlug(c.slug))).map((t) => ({ href: t.path(c.slug), label: t.label(c.city) }));
  if (showCityHub) links.push({ href: `/property/on/${c.slug}`, label: `Homes for sale and neighbourhoods in ${c.city}` });
  const headingId = `more-${c.slug}`;
  const list = (
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="underline hover:text-foreground">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
  );
  if (foldOnPhone) {
    const toggleId = `${headingId}-toggle`;
    return (
      <section className={className} aria-labelledby={headingId}>
        <input type="checkbox" id={toggleId} className="peer sr-only" />
        <label
          htmlFor={toggleId}
          className="flex min-h-[44px] cursor-pointer select-none items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-500 lg:hidden dark:bg-card/40"
        >
          <span className="font-semibold text-foreground">More about {c.city}</span>
          <span className="text-xs text-muted-foreground">{links.length} guides</span>
        </label>
        <h2 id={headingId} className="hidden text-sm font-semibold text-muted-foreground lg:block">
          More about {c.city}
        </h2>
        <div className="hidden peer-checked:block lg:block">{list}</div>
      </section>
    );
  }
  return (
    <section className={className} aria-labelledby={headingId}>
      <h2 id={headingId} className="text-sm font-semibold text-muted-foreground">
        More about {c.city}
      </h2>
      {list}
    </section>
  );
}
