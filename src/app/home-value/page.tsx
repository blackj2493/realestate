/**
 * /home-value — "How much is my house worth in Ontario?" The request form for a free,
 * written price opinion checked by a person, plus links to the 15 city pages. No per-home
 * valuation is rendered (see src/lib/homeValue/content.ts).
 *
 * The page opens with an answer an AI engine can quote: the median sale price in each board
 * city (public aggregates, the same "price" fact as /home-value/{city}). Before 2026-12-13
 * it held no figure, and it ranked at ~61 for "how much is my house worth" queries.
 */
import type { Metadata } from "next";
import HomeValueView from "@/components/homeValue/HomeValueView";
import { getMarketBoard } from "@/lib/data/marketBoard";
import { boardRowFor, buildCityFacts } from "@/lib/data/cityFacts";
import { BOARD_HOME_VALUE_CITIES, ontarioCityPrices, type OntarioPrices } from "@/lib/homeValue/content";
import { titleYear } from "@/lib/seo/titleYear";
import { metaDescription } from "@/lib/seo/metaDescription";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
export const revalidate = 3600;

const TITLE = `How Much Is My House Worth in Ontario? (${titleYear()}) Free Price Opinion`;
const DESCRIPTION =
  "Median sale prices in Ontario's largest markets from MLS® sales, and a free written price opinion for your home, checked by a person. A range with the reasons, by email.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${TITLE} | PureProperty`,
  description: metaDescription(DESCRIPTION),
  alternates: { canonical: `${SITE_URL}/home-value` },
  openGraph: { title: TITLE, description: metaDescription(DESCRIPTION), url: `${SITE_URL}/home-value`, siteName: "PureProperty", type: "website" },
};

async function loadPrices(): Promise<OntarioPrices | null> {
  try {
    const board = await getMarketBoard();
    return ontarioCityPrices(
      BOARD_HOME_VALUE_CITIES.map((c) => ({ ...c, facts: buildCityFacts(c.city, boardRowFor(board.rows, c.city), board.dataAsOf) })),
    );
  } catch (err) {
    console.error("[home-value] board read failed for the Ontario page:", err);
    return null;
  }
}

export default async function HomeValueIndex() {
  const prices = await loadPrices();
  return <HomeValueView city={null} slug={null} facts={null} ontarioPrices={prices} canonical={`${SITE_URL}/home-value`} />;
}
