"use client";

/**
 * CardFacts — the two lines under a dashboard home card's address and brokerage:
 *
 *   $4,820/mo                          (20% down, 25 years, today's 5-yr fixed + tax + fee)
 *   FITS YOUR BUDGET                   (only with a saved budget: lib/dashboard/budget.ts)
 *   SOLD NEARBY ───●───────────        (10th–90th percentile of similar sales, 12 months)
 *   $1.45M      INSIDE        $1.70M
 *
 * States: loading (reserved height, no jump) · locked (not a consumer: sign-in line) ·
 * too few sales (one muted line) · lookup failed (no band line, never a false "too few") ·
 * nothing (not an active home sale: renders null).
 *
 * With a saved budget the monthly cost uses the user's own down payment (all savings left after
 * closing, the CMHC premium financed under 20%), and a budget line says whether the home fits.
 * A home the savings cannot close keeps the standard 20%-down figure.
 * Logic lives in lib/dashboard/cardFacts.ts.
 */

import { formatPrice } from "@/lib/utils";
import { rangeBar, rangeVerdict, shortMoney } from "@/lib/dashboard/cardFacts";
import type { CardFacts as Facts } from "@/lib/dashboard/cardFactsServer";
import { budgetMoney, homeFit, type HomeFit } from "@/lib/dashboard/budget";
import { useBudget } from "@/lib/dashboard/useBudget";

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
  const { status, budget } = useBudget();
  if (facts === undefined) {
    // Reserve the space only while a request is in flight; a failed request shows nothing.
    return loading ? <div className="mt-1.5 h-[46px] animate-pulse bg-muted/60" aria-hidden="true" /> : null;
  }
  if (facts === null || (!facts.monthly && !facts.range && !rangeLocked)) return null;

  const { monthly, range } = facts;
  const showRangeBlock = monthly !== null; // a non-home or non-sale card gets neither line
  const fit =
    monthly && budget && status === "ready"
      ? homeFit(budget, {
          price: ask,
          ratePct: monthly.ratePct,
          taxAnnual: monthly.tax != null ? monthly.tax * 12 : null,
          monthlyFee: monthly.fee,
          toronto: facts.toronto === true,
        })
      : null;
  // The user's own down payment, when their savings can close this home.
  const own = fit && fit.verdict !== "over_cash" ? fit : null;
  const total = monthly && own ? own.monthlyMortgage + (monthly.tax ?? 0) + (monthly.fee ?? 0) : monthly?.total;
  const downLabel = own ? `your ${Math.round(own.downPct)}% down` : `${monthly?.downPct ?? 20}% down`;

  return (
    <div className="mt-1.5 space-y-1 bg-muted/50 px-1.5 py-1 text-[11px] dark:bg-slate-800/50">
      {monthly && (
        <p
          className="flex flex-wrap items-baseline justify-between gap-x-1"
          title={`Mortgage at ${monthly.ratePct}% with ${own ? `your ${own.downPct}%` : `${monthly.downPct}%`} down${
            own ? (own.insured ? ", mortgage insurance included" : "") : ` over ${monthly.amortYears} years`
          }${
            monthly.tax != null ? `, plus ${formatPrice(monthly.tax)} tax` : ""
          }${monthly.fee != null ? `, plus ${formatPrice(monthly.fee)} fee` : ""}`}
        >
          <span>
            <span className="terminal-font font-bold tabular-nums text-foreground">{formatPrice(total ?? monthly.total)}</span>
            <span className="text-muted-foreground">/mo</span>
          </span>
          <span className="text-[10px] text-muted-foreground">
            {monthly.taxMissing ? `${downLabel} · excl. tax` : downLabel}
          </span>
        </p>
      )}

      {fit && <BudgetLine fit={fit} />}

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

const FIT_CLASS = {
  ok: "text-emerald-700 dark:text-emerald-300",
  partial: "text-cyan-700 dark:text-cyan-300",
  over: "text-orange-700 dark:text-orange-300",
} as const;

/** One line: does this home fit the saved budget, and if not, by how much. */
function BudgetLine({ fit }: { fit: HomeFit }) {
  const [tone, text, why] =
    fit.verdict === "fits"
      ? (["ok", "Fits your budget", "Your savings cover the down payment and closing costs, and your income passes the lender's test."] as const)
      : fit.verdict === "cash_ok"
        ? (["partial", "Down payment covered", "Your savings cover the down payment and closing costs. Add your income to your budget to check the lender's test."] as const)
        : fit.verdict === "over_income"
          ? (["over", `Over budget · needs ${budgetMoney(fit.incomeNeeded)} income`, `A lender would likely want a household income of ${formatPrice(fit.incomeNeeded)} for this home.`] as const)
          : (["over", `Over budget · ${budgetMoney(fit.shortBy)} short`, `The minimum down payment and closing costs need about ${formatPrice(fit.savingsNeeded)} in savings.`] as const);
  return (
    <p className={`terminal-font text-[10px] font-bold uppercase tracking-wider ${FIT_CLASS[tone]}`} title={why}>
      {text}
      <span className="sr-only">. {why}</span>
    </p>
  );
}
