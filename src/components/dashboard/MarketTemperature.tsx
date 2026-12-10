"use client";

/**
 * MarketTemperature — one card per tracked market: a buyer's / balanced / seller's verdict,
 * one plain sentence, and the sales ÷ new-listings line over the last year on CREA's bands.
 * Rules and corrections live in lib/dashboard/marketTemperature.ts.
 *
 * States per card: loading (skeleton) · locked (not a consumer, VOW sold data) · error (one
 * market's query failed — the others still show) · thin (too few sales: sentence, no verdict)
 * · data. Colour is never the only signal: every band is labelled in words, and the verdict
 * is text.
 */

import { useEffect, useState } from "react";
import { Thermometer } from "lucide-react";
import { ModuleHead } from "@/components/daylight/primitives";
import VowGateOverlay from "@/components/auth/VowGateOverlay";
import { formatRegionLabel } from "@/lib/regions/formatRegionLabel";
import {
  BUYER_BELOW,
  SELLER_ABOVE,
  VERDICT_LABEL,
  chartSegments,
  chartY,
  monthLabel,
  temperatureSentence,
  type MarketTemperature as Temp,
  type MarketVerdict,
} from "@/lib/dashboard/marketTemperature";

type Market = { region: string; locked?: boolean; error?: boolean; temperature?: Temp };

const W = 300;
const H = 96;

const PILL: Record<MarketVerdict, string> = {
  buyers: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200",
  balanced: "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100",
  sellers: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200",
};

export default function MarketTemperature({ regions }: { regions: string[] }) {
  const key = regions.join("|");
  const [markets, setMarkets] = useState<Market[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    fetch(`/api/market/temperature?regions=${encodeURIComponent(key.split("|").join(","))}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { markets?: Market[] }) => {
        setMarkets(j.markets ?? []);
        setFailed(false);
      })
      .catch((e) => {
        if ((e as Error)?.name === "AbortError") return;
        setFailed(true);
      });
    return () => ctrl.abort();
  }, [key]);

  if (regions.length === 0) return null;
  // Every market errored or the request itself failed: one quiet line, not N broken cards.
  if (failed) {
    return (
      <section className="space-y-3">
        <ModuleHead title="Market temperature" icon={<Thermometer className="h-4 w-4" />} />
        <p className="text-sm text-muted-foreground">Market temperature could not load. Refresh to try again.</p>
      </section>
    );
  }

  const byRegion = new Map((markets ?? []).map((m) => [m.region, m]));
  return (
    <section className="space-y-3" aria-labelledby="market-temperature-heading">
      <ModuleHead
        title={<span id="market-temperature-heading">Market temperature</span>}
        icon={<Thermometer className="h-4 w-4" />}
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {regions.map((r) => (
          // A market missing from the last response was just added: it is loading, not broken.
          <Card key={r} region={r} market={byRegion.get(r)} />
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Sales ÷ new listings, 3-month windows. Under {BUYER_BELOW}% is a buyer&apos;s market, over {SELLER_ABOVE}% a
        seller&apos;s (CREA). Sales are scaled up 15% for the sales our feed does not carry. History starts April 2026.
      </p>
    </section>
  );
}

function Card({ region, market }: { region: string; market: Market | undefined }) {
  const name = formatRegionLabel(region);
  const shell = "relative border border-border bg-card p-3";

  if (!market) {
    return (
      <div className={shell} aria-busy="true">
        <div className="h-4 w-1/2 animate-pulse bg-muted" />
        <div className="mt-2 h-3 w-3/4 animate-pulse bg-muted" />
        <div className="mt-3 h-24 animate-pulse bg-muted/70" />
      </div>
    );
  }
  if (market.locked) {
    return (
      <div className={`${shell} min-h-[180px] overflow-hidden`}>
        <h3 className="text-base font-bold">{name}</h3>
        <VowGateOverlay message="Sign in to see if this is a buyer's or seller's market" />
      </div>
    );
  }
  if (market.error || !market.temperature) {
    return (
      <div className={shell}>
        <h3 className="text-base font-bold">{name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">This market could not load. Refresh to try again.</p>
      </div>
    );
  }

  const t = market.temperature;
  const last = t.current;
  return (
    <article className={shell}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-base font-bold">{name}</h3>
        {t.verdict && (
          <span className={`terminal-font px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${PILL[t.verdict]}`}>
            {VERDICT_LABEL[t.verdict]}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm leading-snug text-muted-foreground">{temperatureSentence(t)}</p>

      {t.points.some((p) => p.snlr != null) && <Chart t={t} />}

      {last && (
        <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-border pt-2 text-[11px]">
          <Stat label="Ratio" value={`${Math.round(last.snlr!)}%`} />
          <Stat label="Sales" value={last.sales.toLocaleString("en-CA")} />
          <Stat label="New listings" value={last.newListings.toLocaleString("en-CA")} />
          <p className="col-span-3 -mt-1 text-[10px] text-muted-foreground">3 months to {monthLabel(last.month)}</p>
        </dl>
      )}
    </article>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="terminal-font text-sm font-bold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function Chart({ t }: { t: Temp }) {
  const segs = chartSegments(t.points, W, H);
  const yS = chartY(SELLER_ABOVE, H);
  const yB = chartY(BUYER_BELOW, H);
  const lastIdx = t.points.length - 1;
  const last = t.points[lastIdx];
  const lastX = t.points.length > 1 ? W : W / 2;
  const first = t.points[0];
  const desc =
    `Sales to new listings ratio, 3-month windows from ${monthLabel(first.month)} to ${monthLabel(last.month)}: ` +
    t.points.map((p) => (p.snlr == null ? "too few sales" : `${Math.round(p.snlr)}%`)).join(", ") + ".";
  return (
    <figure className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-24 w-full" role="img" aria-label={desc}>
        <rect x="0" y="0" width={W} height={yS} className="fill-orange-100 dark:fill-orange-500/10" />
        <rect x="0" y={yS} width={W} height={yB - yS} className="fill-slate-100 dark:fill-slate-700/30" />
        <rect x="0" y={yB} width={W} height={H - yB} className="fill-sky-100 dark:fill-sky-500/10" />
        {segs.map((pts, i) => (
          <polyline key={i} points={pts} fill="none" vectorEffect="non-scaling-stroke" className="stroke-slate-900 dark:stroke-slate-100" strokeWidth="2" />
        ))}
        {last.snlr != null && <circle cx={lastX} cy={chartY(last.snlr, H)} r="3.5" className="fill-slate-900 dark:fill-slate-100" />}
      </svg>
      {/* Band names outside the SVG: preserveAspectRatio="none" would stretch SVG text. */}
      <div className="terminal-font -mt-24 flex h-24 flex-col justify-between px-1 py-0.5 text-[9px] uppercase tracking-wider" aria-hidden="true">
        <span className="text-orange-800 dark:text-orange-200">Seller&apos;s</span>
        <span className="text-slate-600 dark:text-slate-300">Balanced</span>
        <span className="text-sky-800 dark:text-sky-200">Buyer&apos;s</span>
      </div>
      <figcaption className="terminal-font mt-1 flex justify-between text-[9px] text-muted-foreground">
        <span>{monthLabel(first.month)}</span>
        <span>{monthLabel(last.month)}</span>
      </figcaption>
    </figure>
  );
}
