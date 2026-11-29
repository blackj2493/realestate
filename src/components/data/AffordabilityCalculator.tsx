"use client";

/**
 * "How much house can I afford?" calculator: income, savings, other debts, rate, first-time
 * buyer, and (on the Ontario page) the city. The maths is maxAffordablePrice
 * (src/lib/finance/maxPrice.ts); the counts are the city's sales at or under each $25,000 step
 * (data/affordability.json), passed in by the page. The hand-off link opens the city's homes
 * for sale under the price; the price alert below it sends the new ones by email.
 */
import { useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { maxAffordablePrice } from "@/lib/finance/maxPrice";
import { TYPE_GROUPS, type TypeGroup } from "@/lib/data/priceChangeModel";
import { track } from "@/lib/analytics/posthog";
import PriceAlertCapture from "./PriceAlertCapture";

export interface CalcCity {
  city: string;
  slug: string;
  taxPer100k: number;
  sales: number;
  cum: number[];
  byType?: Partial<Record<TypeGroup, { sales: number; cum: number[] } | null>>;
}

const TYPE_NAME: Record<TypeGroup, string> = {
  detached: "Detached houses",
  semiTown: "Semis and townhouses",
  condoApt: "Condo apartments",
  condoTown: "Condo townhouses",
};

const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const parse = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;

function atOrUnder(edges: number[], cum: number[], price: number): number {
  let i = -1;
  while (i + 1 < edges.length && edges[i + 1] <= price) i++;
  return i < 0 ? 0 : cum[i];
}

function MoneyField({ label, value, onChange, suffix }: { label: string; value: string; onChange: (v: string) => void; suffix?: string }) {
  return (
    <label className="block text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="mt-1 flex items-center rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-teal-600/40">
        <span className="text-muted-foreground">$</span>
        <input
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => parse(value) > 0 && onChange(Math.round(parse(value)).toLocaleString("en-CA"))}
          className="w-full bg-transparent px-2 py-2 text-base tabular-nums outline-none"
          aria-label={`${label} in dollars`}
        />
        {suffix && <span className="whitespace-nowrap text-xs text-muted-foreground">{suffix}</span>}
      </span>
    </label>
  );
}

export default function AffordabilityCalculator({
  cities,
  initialSlug,
  edges,
  salesWindow,
  ratePct: defaultRate,
  rateLabel,
}: {
  cities: CalcCity[];
  initialSlug: string;
  edges: number[];
  /** "Nov 2025 to Oct 2026": the sales window of the counts. */
  salesWindow: string;
  ratePct: number;
  rateLabel: string;
}) {
  const id = useId();
  const [slug, setSlug] = useState(initialSlug);
  const [income, setIncome] = useState("150,000");
  const [savings, setSavings] = useState("100,000");
  const [debts, setDebts] = useState("0");
  const [rate, setRate] = useState(defaultRate.toFixed(2));
  const [firstTime, setFirstTime] = useState(false);
  const tracked = useRef(false);

  const c = cities.find((x) => x.slug === slug) ?? cities[0];
  const r = maxAffordablePrice({
    annualIncome: parse(income),
    savings: parse(savings),
    monthlyDebts: parse(debts),
    ratePct: Math.min(15, Math.max(0.5, Number(rate) || defaultRate)),
    firstTime,
    toronto: c.slug === "toronto",
    taxPer100k: c.taxPer100k,
  });

  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    if (!tracked.current) {
      tracked.current = true;
      track("affordability_calculated", { city: c.slug, limit: r?.limit ?? "none" });
    }
  };

  const n = r ? atOrUnder(edges, c.cum, r.price) : 0;
  const pct = c.sales ? Math.round((n / c.sales) * 100) : 0;
  const types = TYPE_GROUPS.flatMap((t) => {
    const g = c.byType?.[t];
    if (!g || !r) return [];
    const k = atOrUnder(edges, g.cum, r.price);
    return [{ t, k, of: g.sales, pct: Math.round((k / g.sales) * 100) }];
  });
  const searchHref = r ? `/properties?city=${encodeURIComponent(c.city)}&maxPrice=${r.price}` : null;

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-lg font-semibold">
        How much house can you afford{cities.length === 1 ? ` in ${c.city}` : ""}?
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {cities.length > 1 && (
          <label className="block text-sm sm:col-span-2">
            <span className="text-muted-foreground">City</span>
            <select
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-teal-600/40"
            >
              {cities.map((x) => (
                <option key={x.slug} value={x.slug}>
                  {x.city}
                </option>
              ))}
            </select>
          </label>
        )}
        <MoneyField label="Household income, before tax" value={income} onChange={edit(setIncome)} suffix="a year" />
        <MoneyField label="Savings for the down payment and closing" value={savings} onChange={edit(setSavings)} />
        <MoneyField label="Other debt payments (car, cards, loans)" value={debts} onChange={edit(setDebts)} suffix="a month" />
        <label className="block text-sm">
          <span className="text-muted-foreground">Mortgage rate, 5-year fixed</span>
          <span className="mt-1 flex items-center rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-teal-600/40">
            <input
              inputMode="decimal"
              value={rate}
              onChange={(e) => edit(setRate)(e.target.value)}
              className="w-full bg-transparent py-2 text-base tabular-nums outline-none"
              aria-label="Mortgage rate in percent"
            />
            <span className="text-muted-foreground">%</span>
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">{rateLabel}</span>
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={firstTime} onChange={(e) => setFirstTime(e.target.checked)} className="h-4 w-4 accent-teal-600" />
          First-time home buyer (land transfer tax rebate, 30-year insured mortgage)
        </label>
      </div>

      <div className="mt-6" aria-live="polite">
        {!r ? (
          <p className="rounded-xl border border-border bg-muted/40 p-4 text-sm">
            These savings do not cover the minimum down payment and the closing costs yet. Add savings to see a price.
          </p>
        ) : (
          <>
            <div className="rounded-xl border border-teal-600/40 bg-teal-600/5 p-4 sm:p-5">
              <p className="text-sm text-muted-foreground">You can afford about</p>
              <p className="text-4xl font-bold tabular-nums tracking-tight sm:text-5xl">{money(r.price)}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {r.limit === "income"
                  ? "Your income sets this limit. More savings lower the mortgage but do not raise it much."
                  : "Your savings set this limit: the down payment and closing costs. A higher income does not raise it."}
              </p>
            </div>

            <dl className="mt-4 divide-y divide-border/60 text-sm">
              <div className="flex justify-between gap-4 py-2">
                <dt>Down payment</dt>
                <dd className="tabular-nums">
                  {money(r.downPayment)} ({r.downPct}%)
                </dd>
              </div>
              {r.insured && (
                <div className="flex justify-between gap-4 py-2">
                  <dt>CMHC insurance, added to the mortgage</dt>
                  <dd className="tabular-nums">{money(r.cmhcPremium)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4 py-2">
                <dt>Mortgage</dt>
                <dd className="tabular-nums">{money(r.mortgage)}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2">
                <dt>
                  Mortgage payment ({r.amortYears} years)
                </dt>
                <dd className="tabular-nums">{money(r.monthlyPayment)} a month</dd>
              </div>
              <div className="flex justify-between gap-4 py-2">
                <dt>Property tax in {c.city}</dt>
                <dd className="tabular-nums">{money(r.monthlyTax)} a month</dd>
              </div>
              <div className="flex justify-between gap-4 py-2">
                <dt>Land transfer tax{firstTime ? ", after the rebate" : ""}</dt>
                <dd className="tabular-nums">{money(r.landTransferTax)}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2">
                <dt>Legal fees, title insurance{r.insured ? ", tax on the CMHC premium" : ""}</dt>
                <dd className="tabular-nums">{money(r.otherClosing)}</dd>
              </div>
            </dl>

            <div className="mt-6">
              <h3 className="text-base font-semibold">What that buys in {c.city}</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {n.toLocaleString("en-CA")} of the {c.sales.toLocaleString("en-CA")} homes that sold in {c.city} from {salesWindow} ({pct}%) sold at or under your price.
              </p>
              {types.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {types.map((x) => (
                    <li key={x.t} className="grid grid-cols-[9.5rem_minmax(0,1fr)_3rem] items-center gap-3 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_3rem]">
                      <span className="truncate">{TYPE_NAME[x.t]}</span>
                      <span className="relative h-3 rounded-full bg-muted" aria-hidden="true">
                        <span className="absolute inset-y-0 left-0 rounded-full bg-teal-600" style={{ width: `${x.pct}%` }} />
                      </span>
                      <span className="text-right tabular-nums">{x.pct}%</span>
                    </li>
                  ))}
                </ul>
              )}
              {types.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Share of each home type that sold at or under your price.</p>}
            </div>

            {searchHref && (
              <Link
                href={searchHref}
                onClick={() => track("affordability_next_step", { city: c.slug, target: "search", maxPrice: r.price })}
                className="mt-6 flex items-center justify-between gap-3 rounded-xl bg-teal-700 px-5 py-4 text-white transition-colors hover:bg-teal-800"
              >
                <span className="font-semibold">See homes for sale in {c.city} under {money(r.price)}</span>
                <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
              </Link>
            )}
            <PriceAlertCapture city={c.city} slug={c.slug} maxPrice={r.price} />
          </>
        )}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        An estimate with the lender rules that apply to most buyers: the stress test, the 39% and 44% debt limits, the federal minimum down payment and
        CMHC premiums. It assumes no condo fee and $100 a month for heat. Your lender confirms the amount when you apply.
      </p>
    </section>
  );
}
