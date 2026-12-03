import type { Metadata } from "next";
import { getCondoFeeBoard } from "@/lib/data/condoFeeBoard";
import { TrackerShell } from "@/components/data/TrackerShell";
import { trackerBySlug } from "@/lib/data/trackers";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { CondoFeesBoard } from "./CondoFeesBoard";
import { titleYear } from "@/lib/seo/titleYear";
import { metaDescription } from "@/lib/seo/metaDescription";
import Link from "next/link";
import { condoAreaBySlug, condoPricesPath, fee2, getCondoData, money } from "@/lib/data/condoPrices";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
export const revalidate = 3600;

const SLUG = "condo-fees";
const DEF = trackerBySlug(SLUG)!;

const H1 = "Average Condo Fees in Toronto & the GTA";
// GSC 2026-12-03: ~150 impressions a year for "average condo fees toronto" and its variants, at
// position ~30 and no clicks: searchers want the number, and the page led with the trend. The
// <title> now carries Toronto's median fee (kept under 70 characters for Bing, as in #750); the
// share title keeps the GTA wording.
const GTA_SLUGS = ["toronto", "mississauga", "brampton", "vaughan", "markham", "richmond-hill", "oakville", "burlington"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function feeAnswer() {
  const file = getCondoData();
  const toronto = condoAreaBySlug("toronto");
  if (!toronto?.all.medianFee) return null;
  const toM = Number(file.to.slice(5, 7));
  const from = `${MONTHS[Number(file.from.slice(5, 7)) - 1]} ${file.from.slice(0, 4)}`;
  const to = toM === 1 ? `Dec ${Number(file.to.slice(0, 4)) - 1}` : `${MONTHS[toM - 2]} ${file.to.slice(0, 4)}`;
  const cities = GTA_SLUGS.map((s) => condoAreaBySlug(s)).filter((c) => c?.all.medianFee) as NonNullable<ReturnType<typeof condoAreaBySlug>>[];
  return { toronto, cities, window: `${from} to ${to}` };
}

const ANSWER = feeAnswer();
const TITLE_SHORT = ANSWER
  ? `Average Condo Fees in Toronto (${titleYear()}): ${money(ANSWER.toronto.all.medianFee!)} a Month`
  : `Average Condo Fees in Toronto & the GTA (${titleYear()})`;
const TITLE = `Average Condo Fees in Toronto & the GTA ${titleYear()}: Where Fees Are Rising Fastest`;
const DESCRIPTION =
  "Where condo maintenance fees are climbing fastest across Toronto and the GTA — the annualized trend in fee per square foot, by neighbourhood, with the typical current fee. Built from MLS® sold data.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${TITLE_SHORT} | PureProperty`,
  description: metaDescription(DESCRIPTION),
  alternates: { canonical: `${SITE_URL}/data/${SLUG}` },
  openGraph: {
    title: TITLE,
    description: metaDescription(DESCRIPTION),
    url: `${SITE_URL}/data/${SLUG}`,
    siteName: "PureProperty",
    type: "website",
    images: [
      ogImageUrl({
        eyebrow: DEF.eyebrow,
        title: "GTA Condo Fee Tracker",
        subtitle: "Where maintenance fees are rising fastest.",
      }),
    ],
  },
};

export default async function CondoFeesPage() {
  const board = await getCondoFeeBoard();

  return (
    <TrackerShell
      slug={SLUG}
      eyebrow={DEF.eyebrow}
      title={H1}
      description={DESCRIPTION}
      crumbs={[{ name: "Home", href: "/" }, { name: "Data", href: "/data" }, { name: "Condo Fee Tracker" }]}
      dataAsOf={board.dataAsOf}
      methodology={
        <>
          <p>
            For every condo building with enough recent sales, we track its{" "}
            <strong>maintenance fee per square foot</strong> over the trailing 24 months and fit an{" "}
            <strong>annualized trend</strong> (a robust log-slope, shrunk toward the long-run baseline when a
            building has few sales, and capped at ±40%/yr). A neighbourhood&apos;s figure is the{" "}
            <strong>median of its buildings&apos; trends</strong> — one vote per building, so a single
            outlier complex cannot define an area. Neighbourhoods need at least five qualifying buildings to
            appear.
          </p>
          <p>
            Bands are set relative to real condo-fee inflation (~3%/yr): <strong>Stable</strong> is at or
            below it, <strong>Moderate</strong> to 6%, <strong>Rising</strong> to 10%, and{" "}
            <strong>Steep</strong> above 10%. Fees are compared per square foot because a bigger unit
            naturally pays more; note that buildings differ in what the fee includes (heat, hydro, water),
            which the per-sqft view does not adjust for. Individual buildings are not named. Source: MLS®
            sold data, refreshed weekly.
          </p>
        </>
      }
      faqs={[
        {
          q: "Why are condo fees rising faster in some neighbourhoods?",
          a: "Fee increases track a building's real costs — insurance, utilities, staffing, and contributions to the reserve fund for major repairs. Areas with older buildings, more amenities, or recent insurance and utility shocks tend to see faster increases.",
        },
        {
          q: "How is the trend calculated?",
          a: "For each building we fit an annualized trend through its fee per square foot across the last 24 months of sales, shrinking toward the long-run baseline when a building has few sales. The neighbourhood figure is the median of its buildings' trends, so one unusual building can't skew an area.",
        },
        {
          q: "What is a normal condo fee increase?",
          a: "Long-run condo-fee inflation in Ontario runs around 2–3% a year. We treat that as the Stable band; anything consistently above roughly 6% a year is climbing meaningfully faster than costs generally.",
        },
        {
          q: "Do you name individual buildings?",
          a: "No. This tracker reports neighbourhood-level aggregates only. Building-level fee history is shown on the relevant listing page rather than published as a ranking.",
        },
      ]}
    >
      {ANSWER && (
        <section aria-labelledby="average-fee" className="mb-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6">
          <h2 id="average-fee" className="text-lg font-semibold">What is the average condo fee in Toronto?</h2>
          <p className="mt-2 text-sm leading-relaxed">
            The median condo fee in Toronto is <strong>{money(ANSWER.toronto.all.medianFee!)} a month</strong>
            {ANSWER.toronto.all.feePsf ? <>, about {fee2(ANSWER.toronto.all.feePsf)} a square foot</> : null}, across{" "}
            {ANSWER.toronto.all.feeSample.toLocaleString("en-CA")} condo apartment sales from {ANSWER.window}.
            {ANSWER.toronto.byUnit.one?.medianFee && ANSWER.toronto.byUnit.two?.medianFee ? (
              <>
                {" "}A one-bedroom pays a median {money(ANSWER.toronto.byUnit.one.medianFee)} and a two-bedroom{" "}
                {money(ANSWER.toronto.byUnit.two.medianFee)}.
              </>
            ) : null}
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">City</th>
                  <th className="py-2 pr-3 text-right font-medium">Median fee / month</th>
                  <th className="py-2 text-right font-medium">Fee / sq ft</th>
                </tr>
              </thead>
              <tbody>
                {ANSWER.cities.map((c) => (
                  <tr key={c.slug} className="border-b border-border/60">
                    <td className="py-2 pr-3">
                      <Link href={condoPricesPath(c.slug)} className="underline underline-offset-4 hover:text-foreground">{c.city}</Link>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{money(c.all.medianFee!)}</td>
                    <td className="py-2 text-right tabular-nums">{c.all.feePsf ? fee2(c.all.feePsf) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Monthly maintenance fees on condo apartments sold {ANSWER.window}, from MLS® sold records. Medians only. Per-square-foot
            figures use the middle of the listed size range and are approximate. The tracker below shows where fees are rising fastest.
          </p>
        </section>
      )}
      {board.rows.length > 0 ? (
        <CondoFeesBoard rows={board.rows} />
      ) : (
        <p className="rounded-md border border-border bg-card/40 p-6 text-sm text-muted-foreground">
          Condo fee data is refreshing — please check back shortly.
        </p>
      )}
    </TrackerShell>
  );
}
