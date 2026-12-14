/**
 * Embeddable city charts — the registry, URLs and words shared by the image route
 * (/embed/chart/{metric}/{city}.png), the "Embed this chart" control on the /data city
 * pages and the /data/embed landing page.
 *
 * WHY AN IMAGE, NOT AN IFRAME. The point of the feature is a backlink. A link inside an
 * iframe belongs to the framed document, not to the blog that embeds it, so it earns the
 * host page nothing. The snippet is therefore a plain <figure><img> with a normal
 * <a href> in its <figcaption>: the link is in the HOST page's HTML. The PNG is served
 * from /embed/ (robots.txt disallows /api/), so Google Images can index it with our name.
 *
 * Pure and dependency-free (no DB, no next/og), so client components can import it.
 */
import { outlookPath } from "@/lib/data/outlookCities";
import { daysOnMarketPath } from "@/lib/seo/cityTopics";

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");

/** The PNG size. 16:9, drawn at 1200 px wide so it stays sharp on a 2x screen at 600 px. */
export const EMBED_WIDTH = 1200;
export const EMBED_HEIGHT = 675;

export const EMBED_METRICS = ["median-price", "days-to-sell", "best-month"] as const;
export type EmbedMetric = (typeof EMBED_METRICS)[number];

export interface EmbedMetricDef {
  id: EmbedMetric;
  /** Short name for the landing page and the control. */
  name: string;
  /** Chart title drawn on the image. */
  title: (city: string) => string;
  /** Text of the backlink in the snippet. */
  linkText: (city: string) => string;
  /** The public /data page the chart comes from, and the page the backlink points at. */
  pagePath: (slug: string) => string;
  /** Alt text: names the chart type, the city, the measure and the period. */
  alt: (city: string, period: string) => string;
}

export const EMBED_METRIC_DEFS: Record<EmbedMetric, EmbedMetricDef> = {
  "median-price": {
    id: "median-price",
    name: "Median sale price by month",
    title: (city) => `${city} median sale price by month`,
    linkText: (city) => `${city} median sale price — PureProperty.ca`,
    pagePath: (slug) => outlookPath(slug),
    alt: (city, period) => `Line chart of the monthly median sale price of all home types in ${city}, Ontario, ${period}. Source: PureProperty.ca.`,
  },
  "days-to-sell": {
    id: "days-to-sell",
    name: "Days to sell, against other cities",
    title: (city) => `How long homes take to sell in ${city}`,
    linkText: (city) => `${city} days on market — PureProperty.ca`,
    pagePath: (slug) => daysOnMarketPath(slug),
    alt: (city, period) => `Bar chart of the median days on market of homes sold in ${city}, Ontario, against other Ontario cities, ${period}. Source: PureProperty.ca.`,
  },
  "best-month": {
    id: "best-month",
    name: "Homes sold by calendar month",
    title: (city) => `Homes sold in ${city} by month`,
    linkText: (city) => `Best month to sell in ${city} — PureProperty.ca`,
    pagePath: (slug) => daysOnMarketPath(slug),
    alt: (city, period) => `Column chart of the number of homes sold in ${city}, Ontario, in each calendar month, ${period}. Source: PureProperty.ca.`,
  },
};

export function isEmbedMetric(s: string): s is EmbedMetric {
  return (EMBED_METRICS as readonly string[]).includes(s);
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Validate the route's two segments: a known metric and "{city-slug}.png". Lower-case
 * only, so one chart has one URL. Returns null for anything else (the route then 404s).
 */
export function parseEmbedParams(metric: string, file: string): { metric: EmbedMetric; slug: string } | null {
  if (!isEmbedMetric(metric)) return null;
  if (typeof file !== "string" || !file.endsWith(".png")) return null;
  const slug = file.slice(0, -4);
  if (slug.length === 0 || slug.length > 60 || !SLUG_RE.test(slug)) return null;
  return { metric, slug };
}

export const embedImagePath = (metric: EmbedMetric, slug: string) => `/embed/chart/${metric}/${slug}.png`;
export const embedImageUrl = (metric: EmbedMetric, slug: string) => `${SITE_URL}${embedImagePath(metric, slug)}`;
export const embedPageUrl = (metric: EmbedMetric, slug: string) => `${SITE_URL}${EMBED_METRIC_DEFS[metric].pagePath(slug)}`;

/** The landing page that lists every chart; the outreach emails link here. */
export const EMBED_LANDING_PATH = "/data/embed";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11" → "November 2026". */
export function ymLabel(ym: string): string {
  return `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
}

/** The Toronto calendar month ("YYYY-MM") of an ISO timestamp. */
export function torontoMonth(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Toronto" }).slice(0, 7);
}

export function addMonths(ym: string, n: number): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}
