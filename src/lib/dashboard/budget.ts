/**
 * The dashboard budget profile: what a household can likely buy, and whether each saved home
 * fits. Pure; the maths is maxPrice.ts (the /data/how-much-house-can-i-afford calculator), so
 * the dashboard and the public calculator can never disagree.
 *
 *   savings        cash for the down payment AND closing costs (land transfer tax, legal)
 *   income         gross household income a year. OPTIONAL: without it only the savings are
 *                  checked, and every line says so ("down payment covered", never "fits")
 *   monthlyDebts   car, cards, loans: the lender's TDS test
 *   firstTime      first-time buyer: land transfer tax rebates and 30-year insured amortization
 *
 * Stored in `buyer_budget` (migration 184), never in the dashboard config: see that file.
 *
 * Property tax. A card uses the listing's own tax when it is plausible; the headline and a card
 * without one use a typical rate per $100,000 (Toronto's is lower, see TAX_PER_100K). That is a
 * small share of the result next to the stress test, and the copy says "likely".
 *
 * Unit-tested in budget.test.ts. Compliance (CLAUDE.md §4): arithmetic on user inputs and the
 * public asking price. No LLM, no VOW data.
 */

import { maxAffordablePrice, needsForPrice, priceBreakdown, type MaxPriceInput } from "@/lib/finance/maxPrice";
import { CITY_PARTS } from "./cityParts";

export interface Budget {
  savings: number;
  /** null = not given. */
  income: number | null;
  monthlyDebts: number;
  firstTime: boolean;
}

// The same bounds as the CHECK constraints in migration 184.
export const MAX_SAVINGS = 50_000_000;
export const MAX_INCOME = 50_000_000;
export const MAX_MONTHLY_DEBTS = 1_000_000;

/** Annual property tax per $100,000 of price, when the listing gives none. */
export const TAX_PER_100K = { toronto: 715, other: 1_000 } as const;

/** maxPrice.ts searches up to this; a result at it means "at least this much". */
export const PRICE_CEILING = 10_000_000;

/** Below this no home is for sale (cardFacts.MIN_SALE_PRICE): "up to $15K" is a no. */
export const PRICE_FLOOR = 50_000;

/**
 * "$120,000", "120000", "120k", "1.2m", "1,2" (typo) → a whole number of dollars, or null.
 * Blank → null. Negative, non-numeric or absurd → null, never a guess.
 */
export function parseMoney(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase().replace(/[$\s]/g, "").replace(/,/g, "");
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?|\.\d+)([km])?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "m" ? 1_000_000 : m[2] === "k" ? 1_000 : 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function intIn(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseMoney(v) : NaN;
  if (n == null || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= min && r <= max ? r : null;
}

/**
 * Validate a budget from the client or the database. null when it is unusable (no savings
 * figure, or any figure out of bounds): the route answers 400, the reader shows no budget.
 * An income of 0 means "not given", the same as blank.
 */
export function cleanBudget(raw: unknown): Budget | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const savings = intIn(r.savings, 0, MAX_SAVINGS);
  if (savings == null) return null;
  let income: number | null = null;
  if (r.income != null && r.income !== "" && r.income !== 0) {
    income = intIn(r.income, 1, MAX_INCOME);
    if (income == null) return null;
  }
  let monthlyDebts = 0;
  const debtsRaw = r.monthlyDebts ?? r.monthly_debts;
  if (debtsRaw != null && debtsRaw !== "") {
    const d = intIn(debtsRaw, 0, MAX_MONTHLY_DEBTS);
    if (d == null) return null;
    monthlyDebts = d;
  }
  const firstTime = r.firstTime === true || r.first_time === true;
  return { savings, income, monthlyDebts, firstTime };
}

/** A dashboard area in the City of Toronto (municipal land transfer tax, lower tax rate). */
export function isTorontoArea(region: string | null | undefined): boolean {
  const r = (region ?? "").trim().toLowerCase();
  if (!r) return false;
  if (r === "toronto" || /^toronto [cwe]\d{2}$/.test(r)) return true;
  return (CITY_PARTS.Toronto ?? []).some((p) => p.name.toLowerCase() === r);
}

function inputFor(b: Budget, opts: { ratePct: number; toronto: boolean; taxPer100k: number; condoFee?: number }): MaxPriceInput {
  return {
    // No income given: check the savings only. maxPrice compares incomeNeeded <= income.
    annualIncome: b.income ?? Number.POSITIVE_INFINITY,
    savings: b.savings,
    monthlyDebts: b.monthlyDebts,
    ratePct: opts.ratePct,
    firstTime: b.firstTime,
    toronto: opts.toronto,
    taxPer100k: opts.taxPer100k,
    monthlyCondoFee: opts.condoFee ?? 0,
  };
}

export type BudgetSummary =
  | {
      kind: "price";
      maxPrice: number;
      /** The search hit PRICE_CEILING: say "over", not a figure. */
      atCeiling: boolean;
      /** What stops a higher price. "cash" with no income means income was not checked. */
      limit: "income" | "cash";
      incomeChecked: boolean;
      /** Mortgage + property tax a month at the max price. */
      monthly: number;
      downPayment: number;
      downPct: number;
      insured: boolean;
    }
  /** The savings do not close even the cheapest home (minimum down + closing costs). */
  | { kind: "no_cash" }
  /** The savings would close, but the lender's test fails at every price (debts too high). */
  | { kind: "no_income" };

/** The headline: the highest price the budget likely allows in this area. */
export function budgetSummary(b: Budget, opts: { ratePct: number; toronto: boolean }): BudgetSummary {
  const taxPer100k = opts.toronto ? TAX_PER_100K.toronto : TAX_PER_100K.other;
  const base = { ratePct: opts.ratePct, toronto: opts.toronto, taxPer100k };
  const found = maxAffordablePrice(inputFor(b, base));
  const r = found && found.price >= PRICE_FLOOR ? found : null;
  if (!r) {
    if (b.income == null) return { kind: "no_cash" };
    const cashOnly = maxAffordablePrice(inputFor({ ...b, income: null }, base));
    return cashOnly && cashOnly.price >= PRICE_FLOOR ? { kind: "no_income" } : { kind: "no_cash" };
  }
  return {
    kind: "price",
    maxPrice: r.price,
    atCeiling: r.price >= PRICE_CEILING,
    limit: r.limit,
    incomeChecked: b.income != null,
    monthly: r.monthlyPayment + r.monthlyTax,
    downPayment: r.downPayment,
    downPct: r.downPct,
    insured: r.insured,
  };
}

export type HomeFit =
  /** Savings close it AND the income passes the lender's test. */
  | { verdict: "fits"; monthlyMortgage: number; downPct: number; insured: boolean }
  /** Savings close it; no income was given, so the lender's test was not run. */
  | { verdict: "cash_ok"; monthlyMortgage: number; downPct: number; insured: boolean }
  /** The savings fall short of the minimum down payment + closing costs. */
  | { verdict: "over_cash"; savingsNeeded: number; shortBy: number }
  /** The savings close it but the lender would want more income. */
  | { verdict: "over_income"; incomeNeeded: number; monthlyMortgage: number; downPct: number; insured: boolean };

/**
 * Does one home fit? `taxAnnual` and `monthlyFee` are the listing's own figures when usable
 * (cardFacts.usableAnnualTax / usableMonthlyFee), else null. null result = no verdict
 * (no price, a bad rate).
 */
export function homeFit(
  b: Budget,
  home: { price: number | null | undefined; ratePct: number; taxAnnual: number | null; monthlyFee: number | null; toronto: boolean }
): HomeFit | null {
  const price = home.price;
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(home.ratePct) || home.ratePct <= 0 || home.ratePct > 25) return null;
  const taxPer100k =
    home.taxAnnual != null && home.taxAnnual > 0
      ? (home.taxAnnual / price) * 100_000
      : home.toronto
        ? TAX_PER_100K.toronto
        : TAX_PER_100K.other;
  const input = inputFor(b, { ratePct: home.ratePct, toronto: home.toronto, taxPer100k, condoFee: home.monthlyFee ?? 0 });
  const r = priceBreakdown(price, input);
  if (!r) {
    const need = needsForPrice(price, {
      ratePct: input.ratePct,
      firstTime: input.firstTime,
      toronto: input.toronto,
      taxPer100k: input.taxPer100k,
      monthlyCondoFee: input.monthlyCondoFee,
    });
    return { verdict: "over_cash", savingsNeeded: need.savings, shortBy: Math.max(0, need.savings - b.savings) };
  }
  const paid = { monthlyMortgage: r.monthlyPayment, downPct: r.downPct, insured: r.insured };
  if (b.income == null) return { verdict: "cash_ok", ...paid };
  if (r.incomeNeeded > b.income) return { verdict: "over_income", incomeNeeded: r.incomeNeeded, ...paid };
  return { verdict: "fits", ...paid };
}

/** "$812K", "$1.25M": short money for the headline and the card chips. */
export function budgetMoney(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 999_500) {
    const m = v / 1_000_000;
    return `$${m >= 10 ? Math.round(m) : Number(m.toFixed(2))}M`;
  }
  if (v >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return `$${v}`;
}
