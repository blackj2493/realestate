/**
 * "Email me new homes under $X in {city}" — the email-only price alert (migration 179).
 *
 * Made from the affordability calculator (src/components/data/PriceAlertCapture.tsx), saved by
 * /api/price-alerts, sent nightly by runPriceAlertsPhase (scripts/worker/alerts.ts). The pieces
 * here are pure so the route, the worker and the tests share one definition of "a valid alert"
 * and "a matching home".
 */
import { STUDY_CITIES } from "@/lib/data/studyCities";
import { areaFilter } from "@/lib/dashboard/area";
import { buildClassClause, buildTransactionClause, SALE_PRICE_FLOOR } from "@/lib/filters/fundamentals";
import { NON_HOME_SUBTYPES } from "@/lib/dashboard/propertyTypes";

export const PRICE_ALERT_MIN = 50_000;
export const PRICE_ALERT_MAX = 20_000_000;
/** Homes per email. The rest are one click away on the search link. */
export const PRICE_ALERT_ROWS = 6;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_EMAIL = 254;
const SOURCES = new Set(["affordability"]);

export interface PriceAlertInput {
  email: string;
  /** Canonical city name from STUDY_CITIES, e.g. "Toronto". */
  city: string;
  maxPrice: number;
  source: string | null;
}

/** The body of a sign-up, checked: a known city, a sane price, an email. Else the reason. */
export function parsePriceAlert(body: unknown): PriceAlertInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > MAX_EMAIL) return { error: "Valid email is required" };
  const raw = typeof b.city === "string" ? b.city.trim().toLowerCase() : "";
  const known = STUDY_CITIES.find((c) => c.city.toLowerCase() === raw || c.slug === raw);
  if (!known) return { error: "Unknown city" };
  const maxPrice = Math.round(Number(b.maxPrice));
  if (!Number.isFinite(maxPrice) || maxPrice < PRICE_ALERT_MIN || maxPrice > PRICE_ALERT_MAX) return { error: "Invalid price" };
  const source = typeof b.source === "string" && SOURCES.has(b.source) ? b.source : null;
  return { email, city: known.city, maxPrice, source };
}

/** Sub-types with no home to buy: a parking space under $800,000 is not "a home under $800,000". */
const NOT_A_HOME = [...NON_HOME_SUBTYPES, "Vacant Land", "Vacant Land Condo"];

/**
 * Typesense filter for the homes this alert mails: residential, for sale, in the city (Toronto,
 * London and Ottawa expand to their feed districts through areaFilter), at or under the price,
 * entered after the watermark.
 */
export function priceAlertFilter(city: string, maxPrice: number, sinceMs: number): string {
  return [
    buildTransactionClause("sale"),
    buildClassClause("residential"),
    `PropertySubType:!=[${NOT_A_HOME.map((s) => `\`${s}\``).join(", ")}]`,
    areaFilter({ kind: "region", name: city }),
    `ListPrice:>=${SALE_PRICE_FLOOR}`,
    `ListPrice:<=${Math.round(maxPrice)}`,
    `EntryTimestamp:>${Math.round(sinceMs)}`,
  ].join(" && ");
}

/** The search page with the same city and price, for "see all" links. */
export function priceAlertSearchUrl(site: string, city: string, maxPrice: number): string {
  return `${site}/properties?city=${encodeURIComponent(city)}&maxPrice=${Math.round(maxPrice)}`;
}
