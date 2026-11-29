/**
 * Emails for the weekly open house alert (migration 180): the confirmation at sign-up and the
 * Thursday list of the city's public open houses from Thursday to Sunday. Pure renderers (§4).
 *
 * Compliance mirrors listingAlertEmail.ts: active (IDX/public) listings only, the brokerage on
 * every row (TRREB §6.3(c)), a one-click unsubscribe, the CASL mailing address in the footer.
 */
import { shell, footer, button, esc, money, listingUrl, MONO, SITE } from "./emailShell";
import type { OpenHouseDay } from "./openHouseAlert";
import { dayLabel, timeLabel } from "@/lib/openHouses/format";
import { openHousesPath } from "@/lib/openHouses/paths";

const homes = (n: number) => `${n.toLocaleString("en-CA")} ${n === 1 ? "home" : "homes"}`;

function itemHtml({ home, slot }: OpenHouseDay["items"][number]): string {
  const when = `${timeLabel(slot) || "Time to be confirmed"}${slot.virtual ? " · virtual" : ""}`;
  return `
    <tr><td style="padding:10px 0;border-bottom:1px solid #e2e8f0;">
      <div style="font-family:${MONO};color:#0f766e;font-size:12px;font-weight:600;">${esc(when)}</div>
      <a href="${listingUrl(home.listing_key)}" style="color:#0f172a;text-decoration:none;font-weight:600;font-size:14px;">${esc(home.address || "Home for sale")}</a>
      <div style="color:#64748b;font-size:12px;margin-top:2px;">${esc(home.brokerage || "Brokerage unavailable")}</div>
      <div style="margin-top:4px;font-size:13px;color:#0f172a;font-family:${MONO};">
        ${home.price != null ? `<strong>${money(home.price)}</strong>` : ""}${home.beds != null ? ` · ${home.beds} bd` : ""}${home.baths != null ? ` · ${home.baths} ba` : ""}
      </div>
    </td></tr>`;
}

/** The Thursday email. Subject in ticker format: "23 open houses · Mississauga · Thu to Sun". */
export function renderOpenHouseAlertEmail(input: {
  city: string;
  slug: string;
  days: OpenHouseDay[];
  total: number;
  shown: number;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const { city, slug, days, total, shown, unsubscribeUrl } = input;
  const subject = `${total.toLocaleString("en-CA")} open ${total === 1 ? "house" : "houses"} · ${city} · Thu to Sun`;
  const pageUrl = `${SITE}${openHousesPath(slug)}`;
  const daysHtml = days
    .map(
      (d) => `
      <h2 style="font-size:12px;color:#334155;text-transform:uppercase;letter-spacing:.10em;margin:22px 0 2px;">${esc(dayLabel(d.date))}</h2>
      <table style="width:100%;border-collapse:collapse;">${d.items.map(itemHtml).join("")}</table>`,
    )
    .join("");
  const body = `
      <h1 style="font-size:18px;color:#0f172a;margin:0 0 4px;">Open houses in ${esc(city)}, Thursday to Sunday</h1>
      <p style="color:#64748b;font-size:13px;margin:0;">${esc(homes(total))} for sale have a public open house. No booking needed.${shown < total ? ` The first ${shown} are below.` : ""}</p>
      ${daysHtml}
      <div style="margin-top:18px;">${button(shown < total ? `See all ${total.toLocaleString("en-CA")} with photos&nbsp;&rarr;` : "See them with photos&nbsp;&rarr;", pageUrl)}</div>
      <p style="color:#64748b;font-size:12px;margin:12px 0 0;">Agents sometimes move or cancel an open house. Check the listing before you go.</p>
      ${footer({
        intro: `You're getting this because you asked PureProperty.ca to email you ${esc(city)} open houses every Thursday.`,
        unsubscribeUrl,
      })}`;
  const html = shell({ preheader: subject, headerLabel: "OPEN HOUSES", body });
  const text = [
    `Open houses in ${city}, Thursday to Sunday`,
    `${homes(total)} for sale have a public open house. No booking needed.`,
    ...days.flatMap((d) => [
      "",
      dayLabel(d.date).toUpperCase(),
      ...d.items.map(
        ({ home, slot }) =>
          `- ${timeLabel(slot) || "Time to be confirmed"}${slot.virtual ? " (virtual)" : ""}: ${home.address}${home.price != null ? ` — ${money(home.price)}` : ""}${home.brokerage ? ` — ${home.brokerage}` : ""}\n  ${listingUrl(home.listing_key)}`,
      ),
    ]),
    "",
    `See them with photos: ${pageUrl}`,
    "Agents sometimes move or cancel an open house. Check the listing before you go.",
    "",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");
  return { subject, html, text };
}

/** Sent once at sign-up. */
export function renderOpenHouseAlertConfirmation(input: { city: string; slug: string; unsubscribeUrl: string }): {
  subject: string;
  html: string;
  text: string;
} {
  const { city, slug, unsubscribeUrl } = input;
  const subject = `Alert on · ${city} open houses · every Thursday`;
  const pageUrl = `${SITE}${openHousesPath(slug)}`;
  const body = `
    <h1 style="font-size:18px;color:#0f172a;margin:0 0 12px;">You're set.</h1>
    <p style="font-size:15px;line-height:1.65;color:#334155;margin:0 0 16px;">Every Thursday morning we'll email you the public open houses in ${esc(city)} from Thursday to Sunday, with the times. None in a week with no open houses.</p>
    <table role="presentation" width="100%" style="border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;"><tr><td style="padding:14px 16px;">
      <div style="color:#64748b;font-size:9px;letter-spacing:.10em;text-transform:uppercase;">Now watching</div>
      <div style="color:#0f172a;font-weight:700;font-size:15px;margin-top:4px;">${esc(city)}</div>
      <div style="font-family:${MONO};color:#475569;font-size:13px;margin-top:6px;">Open houses · every Thursday</div>
    </td></tr></table>
    <div style="margin-top:18px;">${button("See this week's open houses&nbsp;&rarr;", pageUrl)}</div>
    ${footer({
      intro: "Machine-sent by PureProperty Alerts because you asked for this alert on PureProperty.ca.",
      unsubscribeUrl,
      mls: false,
    })}`;
  const text = [
    "You're set.",
    "",
    `Every Thursday morning we'll email you the public open houses in ${city} from Thursday to Sunday, with the times. None in a week with no open houses.`,
    "",
    `See this week's open houses: ${pageUrl}`,
    "",
    `Unsubscribe anytime: ${unsubscribeUrl}`,
  ].join("\n");
  return { subject, html: shell({ preheader: `${city} open houses, every Thursday.`, headerLabel: "ALERT ARMED", body }), text };
}
