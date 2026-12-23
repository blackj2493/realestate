"use client";

/**
 * Sale proceeds calculator. The maths is saleProceeds(). Everything stays in the browser: the
 * figures are not sent, stored or put in the URL.
 */
import { useId, useState } from "react";
import { saleProceeds, type SaleInputs } from "@/lib/finance/saleProceeds";

const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString("en-CA")}`;
const parse = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;

const FIELDS: { key: keyof SaleInputs; label: string; hint: string; start: string; pct?: boolean }[] = [
  { key: "price", label: "Sale price", hint: "What you expect to sell for.", start: "800,000" },
  { key: "mortgage", label: "Mortgage left to pay", hint: "Add any home equity loan or line of credit.", start: "400,000" },
  { key: "commissionPct", label: "Commission, before HST", hint: "An example, not a standard rate. You agree the amount with your brokerage.", start: "4", pct: true },
  { key: "penalty", label: "Mortgage penalty", hint: "Ask your lender for the exact amount. It can be thousands of dollars.", start: "0" },
  { key: "legal", label: "Lawyer", hint: "Usually $400 to $2,500.", start: "1,800" },
  { key: "discharge", label: "Mortgage discharge fee", hint: "Usually $0 to $400.", start: "400" },
  { key: "other", label: "Other costs", hint: "Repairs, staging, moving.", start: "0" },
];

export default function SaleProceedsCalculator() {
  const id = useId();
  const [raw, setRaw] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((f) => [f.key, f.start])));
  const v = Object.fromEntries(FIELDS.map((f) => [f.key, parse(raw[f.key])])) as unknown as SaleInputs;
  const r = saleProceeds(v);
  const rows: [string, number][] = [
    ["Mortgage left to pay", v.mortgage],
    ["Commission", r.commission],
    ["13% HST on the commission", r.commissionHst],
    ["Mortgage penalty", v.penalty],
    ["Lawyer and discharge fee", v.legal + v.discharge],
    ["Other costs", v.other],
  ];

  return (
    <section className="mt-6 grid gap-6 rounded-2xl border border-border bg-card/60 p-5 sm:p-6 md:grid-cols-2" aria-labelledby={`${id}-h`}>
      <div>
        <h2 id={`${id}-h`} className="text-lg font-semibold">Your numbers</h2>
        <p className="mt-1 text-xs text-muted-foreground">The figures are examples. Change them to yours. They stay on your device.</p>
        <div className="mt-4 space-y-4">
          {FIELDS.map((f) => (
            <div key={f.key}>
              <label htmlFor={`${id}-${f.key}`} className="text-sm font-medium">{f.label}</label>
              <span className="mt-1 flex items-center rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-teal-600/40">
                {!f.pct && <span className="text-muted-foreground" aria-hidden="true">$</span>}
                <input
                  id={`${id}-${f.key}`}
                  aria-describedby={`${id}-${f.key}-d`}
                  inputMode="decimal"
                  autoComplete="off"
                  data-ph-mask
                  value={raw[f.key]}
                  onChange={(e) => setRaw((s) => ({ ...s, [f.key]: e.target.value }))}
                  onBlur={() => !f.pct && setRaw((s) => ({ ...s, [f.key]: Math.round(parse(s[f.key])).toLocaleString("en-CA") }))}
                  className="w-full bg-transparent px-2 py-2 text-base tabular-nums outline-none"
                />
                {f.pct && <span className="text-muted-foreground" aria-hidden="true">%</span>}
              </span>
              <p id={`${id}-${f.key}-d`} className="mt-1 text-xs text-muted-foreground">{f.hint}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="md:sticky md:top-20 md:self-start">
        <div className="rounded-xl border border-emerald-600/40 bg-emerald-600/5 p-5" aria-live="polite">
          <p className="text-sm text-muted-foreground">{r.net >= 0 ? "Left after the sale" : "You would need to bring to the closing"}</p>
          <p className="mt-1 break-words text-4xl font-bold tabular-nums" data-ph-mask>{money(r.net)}</p>
          <p className="mt-1 text-sm text-muted-foreground" data-ph-mask>Selling costs you {money(r.sellingCosts)}, before the mortgage.</p>
        </div>
        <dl className="mt-4 divide-y divide-border/60 text-sm" data-ph-mask>
          <div className="flex justify-between gap-4 py-2 font-medium"><dt>Sale price</dt><dd className="tabular-nums">{money(v.price)}</dd></div>
          {rows.map(([label, n]) => (
            <div key={label} className="flex justify-between gap-4 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{n > 0 ? `−${money(n)}` : "$0"}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          An estimate. It leaves out income tax and the property tax and condo fee adjustments your lawyer makes at closing.
        </p>
      </div>
    </section>
  );
}
