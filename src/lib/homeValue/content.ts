/**
 * /home-value content — the city list and the FAQ answers for "how much is my house worth
 * in {city}?" (Google autocomplete 2026-11-08: "how much is my house worth ontario /
 * toronto / calculator / today", "should i sell my house now or wait").
 *
 * THE PAGE RENDERS NO VALUATION. A per-home estimate is VOW-derived analytics and stays
 * behind the consumer gate (VOW_IDX_COMPLIANCE_AUDIT_2026-07-06, R12), and the owner rule
 * for offer cards (2026-11-03) is that "what it is worth" is a written opinion sent later
 * by a person. The page states city AGGREGATES (the public market board) and takes the
 * request. Pure and deterministic.
 */
import { REGION_TO_CITIES, citiesFromRegions } from "@/lib/dashboard/config";
import { cityHubSlug } from "@/lib/listings/listingPath";
import { getCityMarkets } from "@/lib/data/cityMarkets";
import type { CityFacts } from "@/lib/data/cityFacts";

/** The 15 board markets (same list as the market board), slugged like the city hubs. */
export const BOARD_HOME_VALUE_CITIES: { city: string; slug: string }[] = citiesFromRegions(Object.keys(REGION_TO_CITIES)).map((city) => ({
  city,
  slug: cityHubSlug(city),
}));

/** The board markets, then the extra study cities (London, Kitchener, ...) from data/city-markets.json. */
export const HOME_VALUE_CITIES: { city: string; slug: string }[] = [
  ...BOARD_HOME_VALUE_CITIES,
  ...getCityMarkets().cities.map((c) => ({ city: c.city, slug: c.slug })),
];

export interface OntarioPriceRow {
  city: string;
  slug: string;
  price: number;
  /** "November 2026": the last full month, from the fact's measure name. */
  month: string;
  daysToSell: number | null;
}
export interface OntarioPrices {
  rows: OntarioPriceRow[];
  /** The quotable answer for the Ontario page: the range of city medians in one month. */
  answer: string;
  /** The range sentence alone, for the FAQ answer. */
  range: string;
  month: string;
  updatedLabel: string;
  updatedIso: string;
}

const usd0 = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;

/**
 * The Ontario page's answer: each board city's median sale price for the last full month
 * (the same "price" fact as /home-value/{city}), most expensive first. Cities without that
 * fact are left out, and the rows must share one month, so the range compares like with
 * like. null when fewer than 3 cities qualify. Pure.
 */
export function ontarioCityPrices(cities: { city: string; slug: string; facts: CityFacts | null }[]): OntarioPrices | null {
  const all = cities.flatMap(({ city, slug, facts }) => {
    const p = facts?.facts.find((f) => f.id === "price")?.measure;
    const month = p?.name.match(/, ([A-Z][a-z]+ \d{4})$/)?.[1];
    if (!p || !month || !facts) return [];
    const d = facts.facts.find((f) => f.id === "days_to_sell")?.measure.value ?? null;
    return [{ row: { city, slug, price: p.value, month, daysToSell: d }, facts }];
  });
  if (all.length === 0) return null;
  // The most common month: a city a month behind is not compared with the rest.
  const counts = new Map<string, number>();
  for (const { row } of all) counts.set(row.month, (counts.get(row.month) ?? 0) + 1);
  const month = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const same = all.filter(({ row }) => row.month === month);
  if (same.length < 3) return null;
  const rows = same.map(({ row }) => row).sort((a, b) => b.price - a.price);
  const hi = rows[0];
  const lo = rows[rows.length - 1];
  const range =
    `In ${month}, the median sale price of all home types in Ontario's largest markets ranged from ` +
    `${usd0(lo.price)} in ${lo.city} to ${usd0(hi.price)} in ${hi.city} (${rows.length} cities).`;
  const answer = `There is no single price for an Ontario home. ${range} A home's own value depends on the homes most like it that sold nearby.`;
  const latest = same.map(({ facts }) => facts).sort((a, b) => b.updatedIso.localeCompare(a.updatedIso))[0];
  return { rows, answer, range, month, updatedLabel: latest.updatedLabel, updatedIso: latest.updatedIso };
}

export function homeValueCityBySlug(slug: string): string | null {
  return HOME_VALUE_CITIES.find((c) => c.slug === slug.toLowerCase())?.city ?? null;
}

export const homeValuePath = (slug?: string) => (slug ? `/home-value/${slug}` : "/home-value");

/**
 * Measured accuracy of the price-opinion engine, quoted on the page. Source: the
 * leakage-free seller backtest (PureProperty-Ops scripts/research/seller-backtest.mjs,
 * 2026-11-05): 614 past sales, blend of the repeat-sale index, similar sales and the AVM,
 * median absolute error 8.2%. Re-measure before changing the wording.
 */
export const ENGINE_BACKTEST = { sales: 614, medianErrorPct: 8 };

export function homeValueFaqs(place: string, facts: CityFacts | null, priceAnswer: string | null = null): { q: string; a: string }[] {
  const t = (id: string) => facts?.facts.find((f) => f.id === id)?.text ?? null;
  const join = (...xs: (string | null)[]) => xs.filter(Boolean).join(" ");
  const price = t("price") ?? priceAnswer;
  const under = t("under_first_ask");
  const sell = t("days_to_sell");
  const cuts = t("price_cuts");
  return [
    {
      q: `How much is my house worth in ${place}?`,
      a: join(
        "It depends on the home: its size, lot, condition, upgrades and street, and on what similar homes nearby sold for recently.",
        price,
        `For a price opinion on your own home, enter its address on this page. A person checks every opinion and sends it to you by email, free.`
      ),
    },
    {
      q: "How accurate are online home value estimates?",
      a: `An online estimate cannot see inside the home, so it misses condition, renovations and layout. In a test on ${ENGINE_BACKTEST.sales} past sales, our model's typical error was about ${ENGINE_BACKTEST.medianErrorPct}%. That is why a person checks every price opinion we send, and why we give a range, not one number.`,
    },
    {
      q: `What affects home prices in ${place} right now?`,
      a: join(under, sell, cuts) || "Recent sales nearby, how many homes are for sale, and how fast they sell.",
    },
    {
      q: "Should I sell my house now or wait?",
      a: join(
        "No one can know future prices, and PureProperty does not forecast them. A price opinion tells you what your home is likely worth today and how long similar homes take to sell, so you can decide with real numbers.",
        sell
      ),
    },
    {
      q: "Is the price opinion really free?",
      a: "Yes. There is no cost and no obligation. We reply by email, and we do not call unless you ask us to.",
    },
  ];
}
