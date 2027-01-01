/**
 * Emails for the email-only price alert (migration 179): the confirmation sent at sign-up and
 * the nightly "new homes under $X in {city}" list. Pure renderers (§4: deterministic, no LLM).
 *
 * Compliance mirrors listingAlertEmail.ts: active (IDX/public) listings only, the brokerage on
 * every row (TRREB §6.3(c)), a one-click unsubscribe, the CASL mailing address in the footer.
 */
import { shell, footer, button, esc, money, listingUrl, MONO, SITE } from "./emailShell";
import type { SimilarMatch } from "./listingAlertEmail";
import { priceAlertSearchUrl } from "./priceAlert";

export interface PriceAlertEmailInput {
  city: string;
  maxPrice: number;
  /** Newest first, at most PRICE_ALERT_ROWS. */
  matches: SimilarMatch[];
  /** All new homes that matched tonight (can exceed matches.length). */
  total: number;
  unsubscribeUrl: string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

const brokerageLine = (b: string | null) =>
  `<div style="color:#64748b;font-size:12px;margin-top:2px;">${esc(b || "Brokerage unavailable")}</div>`;

const isHttpUrl = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);

// The listing photo is public MLS marketing media (PropTx MediaURL, watermarked with the
// brokerage), so it can go in an email to a reader with no account. alt="" and a grey fill
// mean a blocked or missing photo shows as a clean box, not a broken-image icon.
function photoCell(m: SimilarMatch): string {
  const box = "display:block;width:112px;height:84px;border-radius:6px;border:0;background:#eef2f6;object-fit:cover;";
  const inner = isHttpUrl(m.thumb)
    ? `<img src="${esc(m.thumb)}" width="112" height="84" alt="" style="${box}">`
    : `<span style="${box}"></span>`;
  return `<td width="112" valign="top" style="width:112px;padding:10px 0 10px 10px;">
          <a href="${listingUrl(m.listing_key)}" style="text-decoration:none;">${inner}</a>
        </td>`;
}

/**
 * One property card: photo on the left; price, beds/baths, address, city and brokerage on the
 * right. `topLine` is an optional line above the price (the open house email puts the time there).
 */
export function photoCardHtml(m: SimilarMatch, topLine?: string): string {
  const facts = [m.beds != null ? `${m.beds} bd` : "", m.baths != null ? `${m.baths} ba` : ""].filter(Boolean).join(" · ");
  return `
    <tr><td style="padding:0 0 10px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;">
        <tr>
          ${photoCell(m)}
          <td valign="top" style="padding:10px 12px;">
            ${topLine ? `<div style="font-family:${MONO};color:#0f766e;font-size:12px;font-weight:600;margin-bottom:4px;">${esc(topLine)}</div>` : ""}
            ${m.price != null ? `<div style="font-family:${MONO};font-size:16px;font-weight:700;color:#0f172a;">${money(m.price)}</div>` : ""}
            ${facts ? `<div style="font-family:${MONO};font-size:12px;color:#475569;margin-top:2px;">${facts}</div>` : ""}
            <a href="${listingUrl(m.listing_key)}" style="display:block;color:#0f172a;text-decoration:none;font-weight:600;font-size:14px;margin-top:6px;">${esc(m.address || "New listing")}</a>
            ${m.city ? `<div style="color:#64748b;font-size:12px;margin-top:2px;">${esc(m.city)}</div>` : ""}
            ${brokerageLine(m.brokerage)}
          </td>
        </tr>
      </table>
    </td></tr>`;
}

/** The nightly list. Subject in ticker format: "4 new homes under $850,000 · Mississauga". */
export function renderPriceAlertEmail(input: PriceAlertEmailInput): { subject: string; html: string; text: string } {
  const { city, maxPrice, matches, total, unsubscribeUrl } = input;
  const under = `under ${money(maxPrice)}`;
  const subject = `${plural(total, "new home", "new homes")} ${under} · ${city}`;
  const searchUrl = priceAlertSearchUrl(SITE, city, maxPrice);
  const more = total > matches.length ? total - matches.length : 0;
  const body = `
      <h1 style="font-size:18px;color:#0f172a;margin:0 0 4px;">New homes ${esc(under)} in ${esc(city)}</h1>
      <p style="color:#64748b;font-size:13px;margin:0;">${esc(plural(total, "home", "homes"))} for sale came on the market since the last email.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-top:14px;">${matches.map((m) => photoCardHtml(m)).join("")}</table>
      <div style="margin-top:18px;">${button(more ? `See all ${total.toLocaleString("en-CA")}&nbsp;&rarr;` : `See every home ${esc(under)} in ${esc(city)}&nbsp;&rarr;`, searchUrl)}</div>
      ${footer({
        intro: `You're getting this because you asked PureProperty.ca to email you new homes ${esc(under)} in ${esc(city)}.`,
        unsubscribeUrl,
      })}`;
  const html = shell({ preheader: subject, headerLabel: "PRICE ALERT", body });
  const text = [
    `New homes ${under} in ${city}`,
    "",
    ...matches.map(
      (m) =>
        `- ${m.address || "New listing"}${m.price != null ? ` — ${money(m.price)}` : ""}${m.brokerage ? ` — ${m.brokerage}` : ""}\n  ${listingUrl(m.listing_key)}`,
    ),
    "",
    more ? `See all ${total}: ${searchUrl}` : `See every home ${under} in ${city}: ${searchUrl}`,
    "",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");
  return { subject, html, text };
}

/** Sent once at sign-up. Says what will arrive, when, and how to stop it. */
export function renderPriceAlertConfirmation(input: {
  city: string;
  maxPrice: number;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const { city, maxPrice, unsubscribeUrl } = input;
  const under = `under ${money(maxPrice)}`;
  const subject = `Alert on · new homes ${under} · ${city}`;
  const searchUrl = priceAlertSearchUrl(SITE, city, maxPrice);
  const body = `
    <h1 style="font-size:18px;color:#0f172a;margin:0 0 12px;">You're set.</h1>
    <p style="font-size:15px;line-height:1.65;color:#334155;margin:0 0 16px;">We'll email you the new homes for sale ${esc(under)} in ${esc(city)}. One email on the days new homes come on the market, and none on the days they don't.</p>
    <table role="presentation" width="100%" style="border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;"><tr><td style="padding:14px 16px;">
      <div style="color:#64748b;font-size:9px;letter-spacing:.10em;text-transform:uppercase;">Now watching</div>
      <div style="color:#0f172a;font-weight:700;font-size:15px;margin-top:4px;">${esc(city)}</div>
      <div style="font-family:${MONO};color:#475569;font-size:13px;margin-top:6px;">New homes for sale · ${esc(under)}</div>
    </td></tr></table>
    <div style="margin-top:18px;">${button(`See the homes ${esc(under)} for sale now&nbsp;&rarr;`, searchUrl)}</div>
    ${footer({
      intro: "Machine-sent by PureProperty Alerts because you asked for this alert on PureProperty.ca.",
      unsubscribeUrl,
      mls: false,
    })}`;
  const text = [
    "You're set.",
    "",
    `We'll email you the new homes for sale ${under} in ${city}. One email on the days new homes come on the market, and none on the days they don't.`,
    "",
    `See the homes ${under} for sale now: ${searchUrl}`,
    "",
    `Unsubscribe anytime: ${unsubscribeUrl}`,
  ].join("\n");
  return { subject, html: shell({ preheader: `New homes ${under} in ${city}, by email.`, headerLabel: "ALERT ARMED", body }), text };
}
