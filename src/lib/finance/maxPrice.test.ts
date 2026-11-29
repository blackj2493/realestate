import { describe, expect, it } from "vitest";
import { maxAffordablePrice, needsForPrice, priceBreakdown, type MaxPriceInput } from "./maxPrice";
import { minimumDownPayment } from "./closingCosts";

const base: MaxPriceInput = {
  annualIncome: 150_000,
  savings: 120_000,
  monthlyDebts: 0,
  ratePct: 4.5,
  firstTime: false,
  toronto: false,
  taxPer100k: 700,
};

describe("maxAffordablePrice", () => {
  it("returns the highest price the income allows, to $1,000", () => {
    const r = maxAffordablePrice(base)!;
    expect(r.limit).toBe("income");
    expect(r.incomeNeeded).toBeLessThanOrEqual(150_000);
    expect(priceBreakdown(r.price + 1_000, base)!.incomeNeeded).toBeGreaterThan(150_000);
    expect(r.price % 1_000).toBe(0);
  });

  it("is limited by savings when the income is high", () => {
    const r = maxAffordablePrice({ ...base, annualIncome: 1_000_000, savings: 50_000 })!;
    expect(r.limit).toBe("cash");
    expect(r.downPayment).toBeGreaterThanOrEqual(minimumDownPayment(r.price));
    expect(r.insured).toBe(true);
  });

  it("returns null when the savings do not cover the closing costs", () => {
    expect(maxAffordablePrice({ ...base, savings: 1_000 })).toBeNull();
  });

  it("other debts lower the price", () => {
    const a = maxAffordablePrice(base)!;
    const b = maxAffordablePrice({ ...base, monthlyDebts: 800 })!;
    expect(b.price).toBeLessThan(a.price);
  });

  it("Toronto's second land transfer tax lowers a cash-limited price", () => {
    const rich = { ...base, annualIncome: 1_000_000, savings: 80_000 };
    expect(maxAffordablePrice({ ...rich, toronto: true })!.price).toBeLessThan(maxAffordablePrice(rich)!.price);
  });

  it("a first-time buyer gets the 30-year insured amortization and a higher price", () => {
    const low = { ...base, savings: 40_000 };
    const a = maxAffordablePrice(low)!;
    const b = maxAffordablePrice({ ...low, firstTime: true })!;
    expect(a.amortYears).toBe(25);
    expect(b.amortYears).toBe(30);
    expect(b.price).toBeGreaterThanOrEqual(a.price);
  });

  it("needs 20% down at $1.5M and over", () => {
    const b = priceBreakdown(1_600_000, { ...base, annualIncome: 10_000_000, savings: 300_000 });
    expect(b).toBeNull();
    expect(priceBreakdown(1_600_000, { ...base, annualIncome: 10_000_000, savings: 360_000 })!.insured).toBe(false);
  });
});

describe("needsForPrice", () => {
  it("round-trips: those savings and that income buy the price", () => {
    const opts = { ratePct: 4.5, firstTime: false, toronto: true, taxPer100k: 500 };
    const n = needsForPrice(800_000, opts);
    const r = maxAffordablePrice({ ...opts, annualIncome: n.income, savings: n.savings, monthlyDebts: 0 })!;
    expect(Math.abs(r.price - 800_000)).toBeLessThanOrEqual(1_000);
    expect(n.savings).toBeGreaterThan(minimumDownPayment(800_000));
  });

  it("more savings never turn a price that closes into one that does not", () => {
    // $528,000 (the Burlington median condo, 2026-11): the tax on the CMHC premium used to
    // flip 37,240–38,640 of savings to "cannot close" and broke the build.
    const opts = { ...base, annualIncome: 0, monthlyDebts: 0 };
    let closed = false;
    for (let s = 30_000; s <= 60_000; s += 20) {
      const ok = priceBreakdown(528_000, { ...opts, savings: s }) != null;
      if (closed) expect(ok).toBe(true);
      closed ||= ok;
    }
    expect(closed).toBe(true);
    expect(() => needsForPrice(528_000, base)).not.toThrow();
  });
});
