"use client";

/**
 * "What would the property tax be on this home?" on /data/property-tax/{city}: a price, a home
 * type and, optionally, a community, and the yearly and monthly tax from the median tax per
 * $100,000 of sale price on real tax bills (estimateTax, src/lib/data/propertyTaxModel.ts). The
 * next step is the affordability calculator, which already includes this tax.
 */
import { useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { TAX_HOME_LABEL, TAX_HOME_TYPES, estimateTax, type TaxArea } from "@/lib/data/propertyTaxModel";
import { track } from "@/lib/analytics/posthog";

const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const parse = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;

export default function PropertyTaxCalculator({ area, affordHref }: { area: TaxArea; affordHref: string | null }) {
  const id = useId();
  const [price, setPrice] = useState((area.all.medianPrice ?? 800_000).toLocaleString("en-CA"));
  const [type, setType] = useState<string>("");
  const [community, setCommunity] = useState("");
  const tracked = useRef(false);
  const types = TAX_HOME_TYPES.filter((t) => area.byType[t]?.taxPer100k);
  const communities = area.communities.filter((h) => h.taxPer100k).map((h) => h.name).sort((a, b) => a.localeCompare(b));

  const est = estimateTax(area, parse(price), {
    type: (type || null) as (typeof TAX_HOME_TYPES)[number] | null,
    community: community || null,
  });

  const edited = () => {
    if (tracked.current) return;
    tracked.current = true;
    track("property_tax_calculated", { city: area.slug });
  };

  const field = "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-teal-600/40";

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card/40 p-5 sm:p-6" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-lg font-semibold">
        What would the property tax be on a home in {area.city}?
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="text-muted-foreground">Home price</span>
          <span className="mt-1 flex items-center rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-teal-600/40">
            <span className="text-muted-foreground">$</span>
            <input
              inputMode="numeric"
              value={price}
              onChange={(e) => {
                setPrice(e.target.value);
                edited();
              }}
              onBlur={() => parse(price) > 0 && setPrice(Math.round(parse(price)).toLocaleString("en-CA"))}
              className="w-full bg-transparent px-2 py-2 text-base tabular-nums outline-none"
              aria-label="Home price in dollars"
            />
          </span>
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">Home type</span>
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              edited();
            }}
            className={field}
          >
            <option value="">All home types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {TAX_HOME_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        {communities.length > 0 && (
          <label className="block text-sm">
            <span className="text-muted-foreground">Community</span>
            <select
              value={community}
              onChange={(e) => {
                setCommunity(e.target.value);
                edited();
              }}
              className={field}
            >
              <option value="">All of {area.city}</option>
              {communities.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="mt-6" aria-live="polite">
        {est ? (
          <div className="rounded-xl border border-teal-600/40 bg-teal-600/5 p-4 sm:p-5">
            <p className="text-sm text-muted-foreground">Estimated property tax</p>
            <p className="text-4xl font-bold tabular-nums tracking-tight sm:text-5xl">
              {money(est.annual)}
              <span className="text-lg font-semibold text-muted-foreground"> a year</span>
            </p>
            <p className="mt-1 text-base font-semibold tabular-nums">{money(est.monthly)} a month</p>
            <p className="mt-2 text-sm text-muted-foreground">
              At {money(est.per100k)} a year for every $100,000 of price: the median for {est.basis.label} ({est.basis.sales.toLocaleString("en-CA")}{" "}
              sales).{community && type ? " A community uses all home types." : ""}
            </p>
          </div>
        ) : (
          <p className="rounded-xl border border-border bg-muted/40 p-4 text-sm">Type a price to see the tax.</p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          An estimate. The city bills on the MPAC assessed value, not the price, so a real bill can be higher or lower. Ask the seller for the latest tax bill.
        </p>
      </div>

      {affordHref && (
        <Link
          href={affordHref}
          onClick={() => track("property_tax_next_step", { city: area.slug, target: "affordability" })}
          className="mt-6 flex items-center justify-between gap-3 rounded-xl border border-teal-600/40 bg-teal-600/5 p-4 transition-colors hover:border-teal-600/70"
        >
          <span>
            <span className="block font-semibold">How much home can I afford in {area.city}?</span>
            <span className="mt-1 block text-sm text-muted-foreground">Includes this property tax</span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}
