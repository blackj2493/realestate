/**
 * "Homes like this one nearby" on the keyed /address page. Server component.
 *
 * Two renders, decided by the page's server-side getConsumer() (see src/lib/address/peerFacts.ts):
 *  - consumer + a peer group → the figures for the group most like this home, with the
 *    group named and any fallback explained.
 *  - otherwise (anonymous, Googlebot, or no peer key) → the community table by property
 *    type. No row is marked as this home's: its type and bedrooms are gated VOW fields.
 *
 * Aggregates only: every input is a precomputed group row (counts, shares, medians). No
 * listing row, address or single sale reaches this component. Groups under 5 sales and
 * figures under their floor are dropped by the model before anything renders. Null-safe:
 * with nothing to show it renders nothing.
 */
import Link from "next/link";
import { Users, Lock } from "lucide-react";
import SignInLink from "@/components/auth/SignInLink";
import {
  groupLabel,
  levelNote,
  MIN_PEER_N,
  PUBLIC_COST_MIN_N,
  PUBLIC_PRICE_MIN_N,
  peerFigures,
  peerSummary,
  publicCommunityRows,
  typeNoun,
  windowLabel,
  type PeerFactsRow,
  type PeerFigure,
  type PeerGroup,
} from "@/lib/address/peerFacts";
import { topicCity } from "@/lib/seo/cityTopics";
import { soldCityBySlug } from "@/lib/data/soldPrices";
import { taxAreaBySlug } from "@/lib/data/propertyTax";
import { condoAreaBySlug } from "@/lib/data/condoPrices";
import { DATA_PUBLISHER } from "@/lib/seo/publisher";

const SOURCE =
  "Source: PureProperty analysis of MLS® sales from the MLS® VOW feed (comprehensive but not exhaustive), by the date the deal was signed, $150,000 to $8,000,000. Totals and medians only, refreshed nightly.";

const CONDO_TYPES = new Set(["Condo Apartment", "Condo Townhouse", "Common Element Condo", "Detached Condo", "Semi-Detached Condo", "Leasehold Condo"]);

function updatedLabel(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Toronto" });
}

/** The /data pages that hold the city-wide version of these figures. Only links that resolve. */
function dataLinks(citySlug: string | null, condo: boolean): { href: string; label: string }[] {
  const c = topicCity(citySlug);
  if (!c) return [];
  const out: { href: string; label: string }[] = [];
  if (soldCityBySlug(c.slug)) out.push({ href: `/data/sold-prices/${c.slug}`, label: `${c.city} sold prices by neighbourhood` });
  if (condo && condoAreaBySlug(c.slug)) out.push({ href: `/data/condo-prices/${c.slug}`, label: `${c.city} condo prices and fees` });
  if (taxAreaBySlug(c.slug)) out.push({ href: `/data/property-tax/${c.slug}`, label: `Property tax in ${c.city}` });
  return out;
}

function Footer({ row, citySlug, condo }: { row: PeerFactsRow; citySlug: string | null; condo: boolean }) {
  const links = dataLinks(citySlug, condo);
  const updated = updatedLabel(row.computed_at);
  return (
    <>
      {links.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="text-cyan-700 underline hover:text-foreground dark:text-cyan-300">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {SOURCE}
        {updated ? (
          <>
            {" "}
            Updated <time dateTime={row.computed_at}>{updated}</time>.
          </>
        ) : null}
      </p>
    </>
  );
}

function Tile({ f }: { f: PeerFigure }) {
  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      <div className="text-xs text-muted-foreground">{f.label}</div>
      <div className="mt-0.5 text-lg font-bold text-foreground">{f.value}</div>
      <div className="text-xs text-muted-foreground">{f.sub}</div>
    </div>
  );
}

/** Consumer: the group most like this home. */
function ConsumerView({ group, citySlug }: { group: PeerGroup; citySlug: string | null }) {
  const figs = peerFigures(group.row, "consumer");
  if (!figs.length) return null;
  const label = groupLabel(group.level, group.row);
  const summary = peerSummary(label, group.row, "consumer");
  const note = levelNote(group.level);
  return (
    <section id="peer-facts" className="mb-6 rounded-lg border border-border bg-card/40 p-5" aria-labelledby="peer-facts-heading">
      <h2 id="peer-facts-heading" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-foreground">
        <Users className="h-4 w-4 text-cyan-700 dark:text-cyan-400" /> Homes like this one nearby
      </h2>
      {summary && <p className="mt-2 text-sm text-foreground">{summary}</p>}
      <p className="mt-1 text-xs text-muted-foreground">
        Group: {label}.{note ? ` ${note}` : ""}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {figs.map((f) => (
          <Tile key={f.id} f={f} />
        ))}
      </div>
      <Footer row={group.row} citySlug={citySlug} condo={CONDO_TYPES.has(group.row.sub_type.trim())} />
    </section>
  );
}

const cell = (figs: PeerFigure[], id: PeerFigure["id"]) => figs.find((f) => f.id === id)?.value ?? "–";

/** Anonymous (and the consumer fallback): the community table by property type. */
function PublicView({
  community,
  communityName,
  citySlug,
  canonical,
  showSignUp,
}: {
  community: PeerFactsRow[];
  communityName: string;
  citySlug: string | null;
  canonical: string;
  showSignUp: boolean;
}) {
  const rows = publicCommunityRows(community)
    .map((r) => ({ r, figs: peerFigures(r, "public") }))
    .filter((x) => x.figs.length > 0);
  if (!rows.length) return null;
  const top = rows[0].r;
  const window = windowLabel(top.window_end) ?? "the last 12 months";
  const summary = peerSummary(`${typeNoun(top.sub_type)} in ${communityName}`, top, "public");
  const hasTax = rows.some((x) => x.figs.some((f) => f.id === "tax"));
  const hasFee = rows.some((x) => x.figs.some((f) => f.id === "fee"));
  const condo = rows.some((x) => CONDO_TYPES.has(x.r.sub_type.trim()));
  const title = `What homes sold for in ${communityName}`;
  const dataset = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: `${title}, ${window}`,
    description: rows.map((x) => peerSummary(`${typeNoun(x.r.sub_type)} in ${communityName}`, x.r, "public")).filter(Boolean).join(" "),
    url: `${canonical}#peer-facts`,
    dateModified: new Date(top.computed_at).toISOString(),
    isAccessibleForFree: true,
    creator: DATA_PUBLISHER,
    publisher: DATA_PUBLISHER,
    spatialCoverage: { "@type": "Place", name: `${communityName}, Ontario, Canada` },
    measurementTechnique: SOURCE,
    variableMeasured: rows.flatMap((x) =>
      x.figs.map((f) => ({ "@type": "PropertyValue", ...f.measure, name: `${f.measure.name}, ${typeNoun(x.r.sub_type)}` }))
    ),
  };
  return (
    <section id="peer-facts" className="mb-6 rounded-lg border border-border bg-card/40 p-5" aria-labelledby="peer-facts-heading">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dataset) }} />
      <h2 id="peer-facts-heading" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-foreground">
        <Users className="h-4 w-4 text-cyan-700 dark:text-cyan-400" /> {title}
      </h2>
      {summary && <p className="mt-2 text-sm text-foreground">{summary}</p>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">
            {title} by home type, {window}
          </caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-3 font-medium">Home type</th>
              <th scope="col" className="py-1 pr-3 font-medium">Sales</th>
              <th scope="col" className="py-1 pr-3 font-medium">Median price</th>
              <th scope="col" className="py-1 pr-3 font-medium">vs first ask</th>
              <th scope="col" className="py-1 pr-3 font-medium">Over ask</th>
              <th scope="col" className="py-1 pr-3 font-medium">Days on market</th>
              {hasTax && <th scope="col" className="py-1 pr-3 font-medium">Property tax</th>}
              {hasFee && <th scope="col" className="py-1 font-medium">Condo fee</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ r, figs }) => (
              <tr key={r.sub_type} className="border-t border-border">
                <th scope="row" className="py-1.5 pr-3 font-medium text-foreground">{r.sub_type.trim()}</th>
                <td className="py-1.5 pr-3 font-mono">{Number(r.sales).toLocaleString("en-CA")}</td>
                <td className="py-1.5 pr-3 font-mono">{cell(figs, "price")}</td>
                <td className="py-1.5 pr-3 font-mono">{cell(figs, "ratio")}</td>
                <td className="py-1.5 pr-3 font-mono">{cell(figs, "over_ask")}</td>
                <td className="py-1.5 pr-3 font-mono">{cell(figs, "dom").replace(/ days$/, "")}</td>
                {hasTax && <td className="py-1.5 pr-3 font-mono">{cell(figs, "tax")}</td>}
                {hasFee && <td className="py-1.5 font-mono">{cell(figs, "fee")}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {window}. Medians. Each row counts at least {MIN_PEER_N} sales; a median price needs {PUBLIC_PRICE_MIN_N} sales, and tax
        or fees need {PUBLIC_COST_MIN_N}. &ldquo;First ask&rdquo; is the first asking price of the listing.
      </p>
      {showSignUp && (
        <SignInLink className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-cyan-600/40 bg-cyan-500/5 px-4 py-2.5 text-sm font-medium text-cyan-700 transition-colors hover:bg-cyan-500/10 dark:text-cyan-300">
          <Lock className="h-3.5 w-3.5" /> Homes with this home&rsquo;s type and bedrooms: sign up free
        </SignInLink>
      )}
      <Footer row={top} citySlug={citySlug} condo={condo} />
    </section>
  );
}

export default function PeerFactsSection({
  group,
  community,
  communityName,
  citySlug,
  canonical,
  isConsumer,
}: {
  /** Consumer only: the group most like this home. null for anonymous visitors. */
  group: PeerGroup | null;
  community: PeerFactsRow[];
  communityName: string;
  citySlug: string | null;
  canonical: string;
  isConsumer: boolean;
}) {
  if (group) {
    const v = ConsumerView({ group, citySlug });
    if (v) return v;
  }
  if (!communityName.trim()) return null;
  return <PublicView community={community} communityName={communityName} citySlug={citySlug} canonical={canonical} showSignUp={!isConsumer} />;
}
