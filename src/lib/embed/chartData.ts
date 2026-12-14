/**
 * Server loader for the embeddable charts. Reads the same sources, in the same way, as
 * the /data city page each chart comes from (housing-market/[city], days-on-market/[city]):
 * the nightly market board for the board cities, data/city-markets.json for the extra
 * study cities. Returns null when the city is unknown or its page would not show the
 * chart; throws when the board cannot be read (the route answers 503, not 404).
 */
import { getMarketBoard } from "@/lib/data/marketBoard";
import { boardRowFor } from "@/lib/data/cityFacts";
import { buildOutlook } from "@/lib/data/marketOutlook";
import { buildSellingTime } from "@/lib/data/sellingTime";
import { outlookCityBySlug, OUTLOOK_CITIES } from "@/lib/data/outlookCities";
import { cityMarketBySlug, coveredMarketRows, getCityMarkets, toMarketRow } from "@/lib/data/cityMarkets";
import { bestMonthModel, daysToSellModel, medianPriceModel, type ChartModel } from "@/lib/embed/chartModels";
import type { EmbedMetric } from "@/lib/embed/charts";

/** Every city with a housing-market and a days-on-market page: the board cities, then the extra cities. */
export function embedCities(): { city: string; slug: string }[] {
  return [...OUTLOOK_CITIES, ...getCityMarkets().cities.map((c) => ({ city: c.city, slug: c.slug }))];
}

export async function loadEmbedChart(metric: EmbedMetric, slug: string): Promise<ChartModel | null> {
  const boardCity = outlookCityBySlug(slug);
  const extra = boardCity ? null : cityMarketBySlug(slug);
  const city = boardCity ?? extra?.city ?? null;
  if (!city) return null;

  if (metric === "median-price") {
    // housing-market/[city]: extra cities never touch the board.
    if (extra) return medianPriceModel(city, slug, buildOutlook(extra.city, toMarketRow(extra), getCityMarkets().generatedAt));
    const board = await getMarketBoard();
    return medianPriceModel(city, slug, buildOutlook(city, boardRowFor(board.rows, city), board.dataAsOf));
  }

  // days-on-market/[city]: the rank needs every covered city, so the board is read for extras too.
  const board = await getMarketBoard();
  const rows = coveredMarketRows(board.rows);
  const selling = extra
    ? buildSellingTime(city, toMarketRow(extra), rows, getCityMarkets().generatedAt)
    : buildSellingTime(city, boardRowFor(board.rows, city), rows, board.dataAsOf);
  return metric === "days-to-sell" ? daysToSellModel(city, slug, selling) : bestMonthModel(city, slug, selling);
}

/** Every chart that exists right now, per city — for the landing page. */
export async function loadAllEmbedCharts(): Promise<{ city: string; slug: string; charts: ChartModel[] }[]> {
  const board = await getMarketBoard();
  const rows = coveredMarketRows(board.rows);
  return embedCities().map(({ city, slug }) => {
    const extra = outlookCityBySlug(slug) ? null : cityMarketBySlug(slug);
    const row = extra ? toMarketRow(extra) : boardRowFor(board.rows, city);
    const asOf = extra ? getCityMarkets().generatedAt : board.dataAsOf;
    const outlook = buildOutlook(city, row, asOf);
    const selling = buildSellingTime(city, row, rows, asOf);
    const charts = [medianPriceModel(city, slug, outlook), daysToSellModel(city, slug, selling), bestMonthModel(city, slug, selling)].filter(
      (c): c is ChartModel => c !== null,
    );
    return { city, slug, charts };
  });
}
