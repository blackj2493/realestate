import raw from "@/data/affordability.json";
import { PRICE_EDGES, type AffordCity, type AffordabilityFile } from "@/lib/data/affordabilityModel";
import { TYPE_GROUPS, type TypeGroup } from "@/lib/data/priceChangeModel";
import { taxAreaBySlug } from "@/lib/data/propertyTax";
import { soldCityBySlug } from "@/lib/data/soldPrices";
import { needsForPrice } from "@/lib/finance/maxPrice";
import { GDS_LIMIT_RATIO, TDS_LIMIT_RATIO } from "@/lib/finance/mortgageRates";
export * from "@/lib/data/affordabilityModel";

// ── Page facts ───────────────────────────────────────────────────────────────
//
// /data/how-much-house-can-i-afford(/{city}): "how much house can I afford in {city}". Google
// Trends 2026-11-26: "mortgage calculator" ~32x "toronto housing market" in Ontario. Bank and
// broker calculators stop at a price; these pages also say how many homes in the city sold at or
// under that price in the last 12 months, and the income and savings the median home needs.
// Counts from data/affordability.json (scripts/data/buildAffordability.ts, monthly); property tax
// from data/property-tax.json; the rate is the 5-year fixed seed (getCurrentMortgageRate).

export const affordabilityPath = (slug?: string) => (slug ? `/data/how-much-house-can-i-afford/${slug}` : "/data/how-much-house-can-i-afford");

export const AFFORD_SOURCE_LINE =
  "Source: PureProperty analysis of MLS® sold records from the MLS® VOW feed (comprehensive but not exhaustive), last 12 full months. Lender rules: the federal stress test, 39% GDS and 44% TDS limits, the federal minimum down payment and CMHC premiums.";

/** Fallback when a city has no property tax figure: the Ontario middle of the covered cities. */
export const DEFAULT_TAX_PER_100K = 690;

export const TYPE_NAME: Record<TypeGroup, string> = {
  detached: "detached house",
  semiTown: "semi or townhouse",
  condoApt: "condo apartment",
  condoTown: "condo townhouse",
};

export function getAffordData(): AffordabilityFile {
  return raw as unknown as AffordabilityFile;
}

export function affordCityBySlug(slug: string): AffordCity | null {
  return getAffordData().cities.find((c) => c.slug === slug.toLowerCase()) ?? null;
}

export function taxPer100kFor(slug: string): number {
  return taxAreaBySlug(slug)?.all.taxPer100k ?? DEFAULT_TAX_PER_100K;
}

/** Sales at or under `price`, counted at the highest $25,000 step not above it. */
export function soldAtOrUnder(cum: number[], price: number): { edge: number; n: number } {
  let i = -1;
  while (i + 1 < PRICE_EDGES.length && PRICE_EDGES[i + 1] <= price) i++;
  return i < 0 ? { edge: price, n: 0 } : { edge: PRICE_EDGES[i], n: cum[i] };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const lastMonthLabel = (iso: string) => {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  return m === 1 ? `Dec ${y - 1}` : `${MONTHS[m - 2]} ${y}`;
};
export const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const roundTo = (n: number, step: number) => Math.round(n / step) * step;

export interface TypeNeed {
  type: TypeGroup;
  median: number;
  sales: number;
  income: number;
  savings: number;
}

/** Income and savings for the median home of each type with enough sales. */
export function typeNeeds(c: AffordCity, ratePct: number): TypeNeed[] {
  const opts = { ratePct, firstTime: false, toronto: c.slug === "toronto", taxPer100k: taxPer100kFor(c.slug) };
  return TYPE_GROUPS.flatMap((t) => {
    const g = c.byType[t];
    if (!g) return [];
    const n = needsForPrice(g.median, opts);
    return [{ type: t, median: g.median, sales: g.sales, income: roundTo(n.income, 1000), savings: roundTo(n.savings, 1000) }];
  });
}

export interface CityNeed {
  city: string;
  slug: string;
  median: number;
  income: number;
}

/** Every city by the income the median home (all types) needs, lowest first. */
export function rankedByIncome(file: AffordabilityFile, ratePct: number): CityNeed[] {
  return file.cities
    .flatMap((c) => {
      const median = soldCityBySlug(c.slug)?.all.medianPrice;
      if (!median) return [];
      const n = needsForPrice(median, { ratePct, firstTime: false, toronto: c.slug === "toronto", taxPer100k: taxPer100kFor(c.slug) });
      return [{ city: c.city, slug: c.slug, median, income: roundTo(n.income, 1000) }];
    })
    .sort((a, b) => a.income - b.income);
}

export interface AffordFacts {
  title: string;
  summary: string;
  window: string;
  median: number | null;
  medianNeed: CityNeed | null;
  types: TypeNeed[];
  rank: { position: number; of: number } | null;
  /** Share of last year's sales at or under $500K, $800K and $1M. */
  shares: { price: number; n: number; pct: number }[];
  faqs: { q: string; a: string }[];
}

export function buildAffordFacts(c: AffordCity, file: AffordabilityFile, ratePct: number, year: number): AffordFacts {
  const window = `${monthLabel(file.from)} to ${lastMonthLabel(file.to)}`;
  const types = typeNeeds(c, ratePct);
  const ranked = rankedByIncome(file, ratePct);
  const pos = ranked.findIndex((x) => x.slug === c.slug);
  const medianNeed = pos >= 0 ? ranked[pos] : null;
  const shares = [500_000, 800_000, 1_000_000].map((price) => {
    const n = soldAtOrUnder(c.cum, price).n;
    return { price, n, pct: Math.round((n / c.sales) * 100) };
  });
  const rate = `${ratePct.toFixed(2)}%`;
  const title = `How Much House Can I Afford in ${c.city}? ${year} Income and Savings Needed`;
  const summary = medianNeed
    ? `To buy the median home in ${c.city} (${money(medianNeed.median)}, ${window}), a household needs an income of about ${money(medianNeed.income)} and the minimum down payment plus closing costs, at a ${rate} 5-year fixed rate. Type your own numbers to see your price and how many homes sold at or under it.`
    : `Type your income and savings to see the price you can afford in ${c.city}, and how many homes sold at or under it in the last 12 months.`;

  const det = types.find((t) => t.type === "detached");
  const condo = types.find((t) => t.type === "condoApt");
  const faqs: { q: string; a: string }[] = [];
  if (det)
    faqs.push({
      q: `How much income do I need to buy a house in ${c.city}?`,
      a: `The median detached house in ${c.city} sold for ${money(det.median)} (${window}, ${det.sales.toLocaleString("en-CA")} sales). With the minimum down payment and a ${rate} 5-year fixed rate, a lender asks for a household income of about ${money(det.income)} and about ${money(det.savings)} saved for the down payment and closing costs.`,
    });
  if (condo)
    faqs.push({
      q: `How much income do I need to buy a condo in ${c.city}?`,
      a: `The median condo apartment in ${c.city} sold for ${money(condo.median)}. With the minimum down payment and a ${rate} rate, that needs a household income of about ${money(condo.income)} before condo fees, and about ${money(condo.savings)} saved. Half of the monthly condo fee counts in the lender's test, so the fee raises the income needed.`,
    });
  faqs.push({
    q: `How many homes in ${c.city} sold for under $${shares[1].price / 1000},000?`,
    a: `${shares[1].n.toLocaleString("en-CA")} of the ${c.sales.toLocaleString("en-CA")} homes that sold in ${c.city} from ${window} (${shares[1].pct}%) sold for ${money(shares[1].price)} or less. ${shares[0].pct}% sold for ${money(shares[0].price)} or less, and ${shares[2].pct}% for ${money(shares[2].price)} or less.`,
  });
  faqs.push({
    q: "How do lenders decide how much I can borrow?",
    a: `They test the payment at the higher of your rate plus 2% and 5.25% (the stress test). The mortgage payment, property tax, heat and half of any condo fee must stay under ${Math.round(GDS_LIMIT_RATIO * 100)}% of gross income, and under ${Math.round(TDS_LIMIT_RATIO * 100)}% with your other debts added. With under 20% down, the mortgage needs CMHC insurance and the premium is added to the loan.`,
  });
  faqs.push({
    q: "How much do I need for a down payment in Ontario?",
    a: "5% of the price up to $500,000, 10% of the part from $500,000 to $1.5 million, and 20% of the whole price at $1.5 million or more. You also need cash for the land transfer tax, legal fees and title insurance on closing day.",
  });

  return {
    title,
    summary,
    window,
    median: medianNeed?.median ?? null,
    medianNeed,
    types,
    rank: pos >= 0 ? { position: pos + 1, of: ranked.length } : null,
    shares,
    faqs,
  };
}

/** The calculator's view of one city: its tax rate and sale counts (types only on a city page). */
export function calcCity(c: AffordCity, withTypes: boolean) {
  return {
    city: c.city,
    slug: c.slug,
    taxPer100k: taxPer100kFor(c.slug),
    sales: c.sales,
    cum: c.cum,
    ...(withTypes
      ? { byType: Object.fromEntries(TYPE_GROUPS.map((t) => [t, c.byType[t] ? { sales: c.byType[t]!.sales, cum: c.byType[t]!.cum } : null])) }
      : {}),
  };
}

/** "Typical rate on Nov 1, 2026. Type your own." for the rate field. */
export function rateLabel(asOf: string | null): string {
  if (!asOf) return "A typical rate. Type the rate you were offered.";
  const d = new Date(`${asOf.slice(0, 10)}T12:00:00Z`);
  return `Typical rate, ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}. Type the rate you were offered.`;
}
