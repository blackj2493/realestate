"use client";

/**
 * CardFacts — the two lines under a dashboard home card's address and brokerage:
 *
 *   $4,820/mo                          (20% down, 25 years, today's 5-yr fixed + tax + fee)
 *   SOLD NEARBY ───●───────────        (10th–90th percentile of similar sales, 12 months)
 *   $1.45M      INSIDE        $1.70M
 *
 * States: loading (reserved height, no jump) · locked (not a consumer: sign-in line) ·
 * too few sales (one muted line) · lookup failed (no band line, never a false "too few") ·
 * nothing (not an active home sale: renders null).
 * Logic lives in lib/dashboard/cardFacts.ts.
 */

import { formatPrice } from "@/lib/utils";
import { rangeBar, rangeVerdict, shortMoney } from "@/lib/dashboard/cardFacts";
import type { CardFacts as Facts } from "@/lib/dashboard/cardFactsServer";

const VERDICT_TEXT = { inside: "Inside", above: "Above", below: "Below" } as const;
const VERDICT_CLASS = {
  inside: "text-cyan-700 dark:text-cyan-300",
  above: "text-orange-700 dark:text-orange-300",
  below: "text-emerald-700 dark:text-emerald-300",
} as const;
const DOT_CLASS = {
  inside: "bg-cyan-700 dark:bg-cyan-300",
  above: "bg-orange-600 dark:bg-orange-400",
  below: "bg-emerald-600 dark:bg-emerald-400",
} as const;

export default function CardFacts({
  facts,
  ask,
  loading,
  rangeLocked,
}: {
  /** undefined = not fetched yet; null = nothing applies. */
  facts: Facts | null | undefined;
  ask: number | null | undefined;
  loading: boolean;
  rangeLocked: boolean;
}) {
  if (facts === undefined) {
    // Reserve the space only while a request is in flight; a failed request shows nothing.
    return loading ? <div className="mt-1.5 h-[46px] animate-pulse bg-muted/60" aria-hidden="true" /> : null;
  }
  if (facts === null || (!facts.monthly && !facts.range && !rangeLocked)) return null;

  const { monthly, range } = facts;
  const showRangeBlock = monthly !== null; // a non-home or non-sale card gets neither line

  return (
    <div className="mt-1.5 space-y-1 bg-muted/50 px-1.5 py-1 text-[11px] dark:bg-slate-800/50">
      {monthly && (
        <p
          className="flex flex-wrap items-baseline justify-between gap-x-1"
          title={`Mortgage at ${monthly.ratePct}% with ${monthly.downPct}% down over ${monthly.amortYears} years${
            monthly.tax != null ? `, plus ${formatPrice(monthly.tax)} tax` : ""
          }${monthly.fee != null ? `, plus ${formatPrice(monthly.fee)} fee` : ""}`}
        >
          <span>
            <span className="terminal-font font-bold tabular-nums text-foreground">{formatPrice(monthly.total)}</span>
            <span className="text-muted-foreground">/mo</span>
          </span>
          <span className="text-[10px] text-muted-foreground">
            {monthly.taxMissing ? "20% down · excl. tax" : "20% down"}
          </span>
        </p>
      )}

      {showRangeBlock && rangeLocked && (
        <p className="text-[10px] text-muted-foreground">Sign in to see what similar homes sold for</p>
      )}

      {showRangeBlock && !rangeLocked && !range && !facts.rangeFailed && (
        <p className="text-[10px] text-muted-foreground">Too few similar sales to compare</p>
      )}

      {showRangeBlock && !rangeLocked && range && ask != null && ask > 0 && <RangeBar ask={ask} range={range} />}
    </div>
  );
}

function RangeBar({ ask, range }: { ask: number; range: NonNullable<Facts["range"]> }) {
  const v = rangeVerdict(ask, range);
  const g = rangeBar(ask, range);
  const where = range.rung === "community" ? "in this community" : "in this postal area";
  const label =
    `Asking ${formatPrice(ask)} is ${v === "inside" ? "inside" : v} the range similar homes sold for ${where}: ` +
    `${formatPrice(range.p10)} to ${formatPrice(range.p90)}, from ${range.n} sales in the last 12 months.`;
  return (
    <div role="img" aria-label={label} title={label}>
      <p className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">Sold nearby · 12 mo</p>
      <div className="relative mt-1 h-1.5 bg-border/70">
        <div className="absolute inset-y-0 bg-cyan-500/35" style={{ left: `${g.bandLeft}%`, right: `${100 - g.bandRight}%` }} />
        <div className="absolute inset-y-0 w-px bg-cyan-700/60 dark:bg-cyan-300/60" style={{ left: `${g.medianAt}%` }} />
        <div
          className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card ${DOT_CLASS[v]}`}
          style={{ left: `${g.dot}%` }}
        />
      </div>
      <p className="terminal-font mt-0.5 flex justify-between text-[9px] tabular-nums text-muted-foreground">
        <span>{shortMoney(range.p10)}</span>
        <span className={`font-bold uppercase ${VERDICT_CLASS[v]}`}>{VERDICT_TEXT[v]}</span>
        <span>{shortMoney(range.p90)}</span>
      </p>
    </div>
  );
}
