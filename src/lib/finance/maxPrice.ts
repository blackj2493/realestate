/**
 * "How much house can I afford?" — the highest price a household can buy, given its income,
 * its savings and its other debts. The mirror image of incomeToQualify (affordability.ts):
 * it searches the price at which both limits still hold.
 *
 *   CASH:   savings >= down payment + land transfer tax (after first-time rebates) + RST on
 *           the CMHC premium + legal and title costs, and the down payment >= the legal minimum.
 *           All savings left after closing costs go into the down payment.
 *   INCOME: the income the lender's GDS/TDS limits require at the stress rate (incomeToQualify)
 *           <= the household income. The CMHC premium is financed into the mortgage.
 *
 * Amortization: an insured mortgage (under 20% down) is 25 years, or 30 years for a
 * first-time buyer (federal rule since 2024-12-15); an uninsured mortgage is 30 years, the
 * usual bank maximum. Property tax = price x the city's tax per $100,000 of sale price.
 *
 * Both limits rise with the price, so a binary search to $1,000 finds the answer. Pure.
 */
import { incomeToQualify } from "./affordability";
import { calculateCanadianMonthlyMortgage } from "./canadianMortgage";
import { cmhcPremiumRate, minimumDownPayment } from "./closingCosts";
import { CMHC_PREMIUM_PST_RATE, CMHC_PREMIUM_TIERS, DEFAULT_OTHER_COSTS, MIN_DOWN } from "./closingCostRates";
import { landTransferTax } from "@/lib/tax/landTransferTax";

export interface MaxPriceInput {
  /** Gross household income a year. */
  annualIncome: number;
  /** Savings for the down payment AND the closing costs. */
  savings: number;
  /** Other monthly debt payments (car, cards, loans). */
  monthlyDebts: number;
  /** The rate offered (the stress test adds to it). */
  ratePct: number;
  firstTime: boolean;
  /** The home is in the City of Toronto (municipal land transfer tax). */
  toronto: boolean;
  /** Annual property tax per $100,000 of price in the city. */
  taxPer100k: number;
  /** Monthly condo fee (half counts in the lender's test). */
  monthlyCondoFee?: number;
}

export interface PriceBreakdown {
  price: number;
  downPayment: number;
  downPct: number;
  insured: boolean;
  cmhcPremium: number;
  /** Loan plus the financed CMHC premium. */
  mortgage: number;
  amortYears: number;
  /** Payment at the offered rate (not the stress rate). */
  monthlyPayment: number;
  monthlyTax: number;
  landTransferTax: number;
  /** Legal and title costs plus the RST on the CMHC premium. */
  otherClosing: number;
  /** Income the lender requires for this price. */
  incomeNeeded: number;
}

export interface MaxPriceResult extends PriceBreakdown {
  /** What stopped a higher price: the income test or the savings. */
  limit: "income" | "cash";
}

const STEP = 1_000;
const CEILING = 10_000_000;

/** The full cost picture of one price, or null when the savings cannot close it. */
export function priceBreakdown(price: number, input: MaxPriceInput): PriceBreakdown | null {
  const p = Math.max(0, Math.round(price));
  if (p <= 0) return null;
  const ltt = landTransferTax(p, { toronto: input.toronto, firstTime: input.firstTime }).total;
  const fixed = DEFAULT_OTHER_COSTS.legalFees + DEFAULT_OTHER_COSTS.titleInsurance;
  const cash = Math.max(0, input.savings) - ltt - fixed;
  // The RST on the CMHC premium is cash at closing, so it comes out of the down payment, and
  // the premium tier depends on the down payment. Solve each tier exactly and keep the largest
  // down payment that lands inside its own tier: more savings never give a smaller one.
  let down = Math.min(p, cash);
  const insurable = p < MIN_DOWN.insuredCap;
  if (insurable && (p - down) / p > 0.8) {
    let best = -Infinity;
    for (const t of CMHC_PREMIUM_TIERS) {
      const k = CMHC_PREMIUM_PST_RATE * t.rate;
      const d = (cash - k * p) / (1 - k);
      if (cmhcPremiumRate((p - d) / p) === t.rate) best = Math.max(best, d);
    }
    if (!Number.isFinite(best)) return null;
    down = best;
  }
  const premium = insurable ? (p - down) * cmhcPremiumRate((p - down) / p) : 0;
  const premiumTax = premium * CMHC_PREMIUM_PST_RATE;
  if (down + 1e-6 < minimumDownPayment(p)) return null;
  const loan = p - down;
  const insured = premium > 0;
  const amortYears = insured && !input.firstTime ? 25 : 30;
  const mortgage = loan + premium;
  const annualTax = (p * Math.max(0, input.taxPer100k)) / 100_000;
  const q = incomeToQualify({
    loanAmount: mortgage,
    contractRatePct: input.ratePct,
    amortYears,
    annualPropertyTax: annualTax,
    monthlyCondoFees: input.monthlyCondoFee ?? 0,
    monthlyOtherDebt: Math.max(0, input.monthlyDebts),
  });
  return {
    price: p,
    downPayment: Math.round(down),
    downPct: Math.round((down / p) * 1000) / 10,
    insured,
    cmhcPremium: Math.round(premium),
    mortgage: Math.round(mortgage),
    amortYears,
    monthlyPayment: Math.round(calculateCanadianMonthlyMortgage(mortgage, input.ratePct / 100, amortYears * 12)),
    monthlyTax: Math.round(annualTax / 12),
    landTransferTax: Math.round(ltt),
    otherClosing: Math.round(fixed + premiumTax),
    incomeNeeded: q.requiredAnnualIncome,
  };
}

const fits = (b: PriceBreakdown | null, income: number) => b != null && b.incomeNeeded <= income;

/** The highest price (to $1,000) that both the savings and the income allow, else null. */
export function maxAffordablePrice(input: MaxPriceInput): MaxPriceResult | null {
  const income = Math.max(0, input.annualIncome);
  let lo = 0;
  let hi = CEILING / STEP;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(priceBreakdown(mid * STEP, input), income)) lo = mid;
    else hi = mid - 1;
  }
  if (lo === 0) return null;
  const best = priceBreakdown(lo * STEP, input)!;
  const next = priceBreakdown((lo + 1) * STEP, input);
  return { ...best, limit: next == null ? "cash" : "income" };
}

/**
 * Income and savings needed to buy a home at `price` with the legal minimum down payment:
 * the figure the city pages state for the median home ("to buy the median detached house
 * in {city} you need ..."). Savings = minimum down + closing costs.
 */
export function needsForPrice(price: number, opts: Omit<MaxPriceInput, "annualIncome" | "savings" | "monthlyDebts">): { income: number; savings: number } {
  const p = Math.round(price);
  // Find the smallest savings that closes at this price (to $500), then the income for it.
  let lo = 0;
  let hi = p * 2;
  const probe = (s: number) => priceBreakdown(p, { ...opts, annualIncome: 0, savings: s, monthlyDebts: 0 });
  while (hi - lo > 500) {
    const mid = (lo + hi) / 2;
    if (probe(mid)) hi = mid;
    else lo = mid;
  }
  const savings = Math.ceil(hi / 500) * 500;
  return { income: probe(savings)!.incomeNeeded, savings };
}
