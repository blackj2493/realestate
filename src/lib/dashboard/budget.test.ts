import { describe, it, expect } from "vitest";
import {
  budgetMoney,
  budgetSummary,
  cleanBudget,
  homeFit,
  isTorontoArea,
  parseMoney,
  PRICE_CEILING,
  type Budget,
} from "./budget";
import { maxAffordablePrice } from "@/lib/finance/maxPrice";

const RATE = 4.69;
const family: Budget = { savings: 150_000, income: 180_000, monthlyDebts: 500, firstTime: true };

describe("parseMoney", () => {
  it("reads the ways people type money", () => {
    expect(parseMoney("120000")).toBe(120_000);
    expect(parseMoney("$120,000")).toBe(120_000);
    expect(parseMoney(" 120k ")).toBe(120_000);
    expect(parseMoney("1.2m")).toBe(1_200_000);
    expect(parseMoney(".5M")).toBe(500_000);
    expect(parseMoney(85_000.4)).toBe(85_000);
  });

  it("returns null rather than guess", () => {
    for (const bad of ["", "  ", "-5", "abc", "12k5", "1e6", null, undefined, NaN, -1, {}]) {
      expect(parseMoney(bad)).toBeNull();
    }
  });
});

describe("cleanBudget", () => {
  it("accepts client and database shapes", () => {
    expect(cleanBudget({ savings: "150k", income: "180,000", monthlyDebts: "500", firstTime: true })).toEqual(family);
    expect(cleanBudget({ savings: 150000, income: 180000, monthly_debts: 500, first_time: true })).toEqual(family);
  });

  it("treats blank or zero income as not given, and blank debts as none", () => {
    expect(cleanBudget({ savings: 1, income: "" })).toEqual({ savings: 1, income: null, monthlyDebts: 0, firstTime: false });
    expect(cleanBudget({ savings: 1, income: 0, monthlyDebts: "" })?.income).toBeNull();
  });

  it("rejects a missing savings figure and anything out of bounds", () => {
    expect(cleanBudget(null)).toBeNull();
    expect(cleanBudget({})).toBeNull();
    expect(cleanBudget({ savings: "" })).toBeNull();
    expect(cleanBudget({ savings: 60_000_000 })).toBeNull();
    expect(cleanBudget({ savings: 1, income: "lots" })).toBeNull();
    expect(cleanBudget({ savings: 1, monthlyDebts: -1 })).toBeNull();
    expect(cleanBudget({ savings: 1, monthlyDebts: 2_000_000 })).toBeNull();
  });

  it("never reads a truthy string as first-time", () => {
    expect(cleanBudget({ savings: 1, firstTime: "yes" })?.firstTime).toBe(false);
  });
});

describe("isTorontoArea", () => {
  it("knows Toronto, its districts and its parts", () => {
    expect(isTorontoArea("Toronto")).toBe(true);
    expect(isTorontoArea("Toronto C12")).toBe(true);
    expect(isTorontoArea("Scarborough")).toBe(true);
    expect(isTorontoArea("Mississauga")).toBe(false);
    expect(isTorontoArea("Barrhaven")).toBe(false);
    expect(isTorontoArea(null)).toBe(false);
  });
});

describe("budgetSummary", () => {
  it("matches the public calculator", () => {
    const s = budgetSummary(family, { ratePct: RATE, toronto: false });
    const ref = maxAffordablePrice({
      annualIncome: 180_000,
      savings: 150_000,
      monthlyDebts: 500,
      ratePct: RATE,
      firstTime: true,
      toronto: false,
      taxPer100k: 1_000,
    })!;
    expect(s).toMatchObject({ kind: "price", maxPrice: ref.price, limit: "income", incomeChecked: true, atCeiling: false });
  });

  it("checks the savings only when no income is given, and says so", () => {
    const withIncome = budgetSummary(family, { ratePct: RATE, toronto: false });
    const cashOnly = budgetSummary({ ...family, income: null }, { ratePct: RATE, toronto: false });
    expect(cashOnly).toMatchObject({ kind: "price", limit: "cash", incomeChecked: false });
    if (cashOnly.kind !== "price" || withIncome.kind !== "price") throw new Error("expected prices");
    expect(cashOnly.maxPrice).toBeGreaterThan(withIncome.maxPrice);
  });

  it("charges Toronto's land transfer tax, so the same savings buy less there", () => {
    const cash = { ...family, income: null };
    const t = budgetSummary(cash, { ratePct: RATE, toronto: true });
    const o = budgetSummary(cash, { ratePct: RATE, toronto: false });
    if (t.kind !== "price" || o.kind !== "price") throw new Error("expected prices");
    expect(t.maxPrice).toBeLessThan(o.maxPrice);
  });

  it("says no_cash when the savings close nothing worth calling a home", () => {
    expect(budgetSummary({ ...family, savings: 3_000 }, { ratePct: RATE, toronto: false })).toEqual({ kind: "no_cash" });
    expect(budgetSummary({ ...family, savings: 0, income: null }, { ratePct: RATE, toronto: false })).toEqual({ kind: "no_cash" });
  });

  it("says no_income when the debts fail the lender's test at every price", () => {
    expect(budgetSummary({ ...family, monthlyDebts: 20_000 }, { ratePct: RATE, toronto: false })).toEqual({ kind: "no_income" });
  });

  it("flags the search ceiling instead of printing it as a limit", () => {
    const rich = { savings: 50_000_000, income: 50_000_000, monthlyDebts: 0, firstTime: false };
    expect(budgetSummary(rich, { ratePct: RATE, toronto: true })).toMatchObject({ kind: "price", maxPrice: PRICE_CEILING, atCeiling: true });
  });
});

describe("homeFit", () => {
  const home = (price: number | null, extra: Partial<Parameters<typeof homeFit>[1]> = {}) =>
    homeFit(family, { price, ratePct: RATE, taxAnnual: 5_200, monthlyFee: null, toronto: false, ...extra });

  it("fits, over on income, over on cash, as the price climbs", () => {
    expect(home(600_000)?.verdict).toBe("fits");
    expect(home(1_200_000)).toMatchObject({ verdict: "over_income" });
    const over = home(2_000_000);
    expect(over?.verdict).toBe("over_cash");
    if (over?.verdict !== "over_cash") throw new Error("expected over_cash");
    // Over $1.5M the minimum is 20%: $400K down plus closing costs.
    expect(over.savingsNeeded).toBeGreaterThan(400_000);
    expect(over.shortBy).toBe(over.savingsNeeded - family.savings);
  });

  it("puts every dollar of savings left after closing into the down payment", () => {
    const f = home(600_000);
    if (f?.verdict !== "fits") throw new Error("expected fits");
    expect(f.downPct).toBeGreaterThan(20);
    expect(f.insured).toBe(false);
  });

  it("finances the CMHC premium under 20% down", () => {
    const f = home(799_999);
    if (f?.verdict !== "fits") throw new Error("expected fits");
    expect(f.insured).toBe(true);
  });

  it("says cash_ok, never fits, without an income", () => {
    const f = homeFit({ ...family, income: null }, { price: 1_200_000, ratePct: RATE, taxAnnual: null, monthlyFee: null, toronto: false });
    expect(f?.verdict).toBe("cash_ok");
  });

  it("counts a condo fee against the income test", () => {
    const tight = { ...family, income: 150_000 };
    const noFee = homeFit(tight, { price: 750_000, ratePct: RATE, taxAnnual: 4_000, monthlyFee: null, toronto: false });
    const fee = homeFit(tight, { price: 750_000, ratePct: RATE, taxAnnual: 4_000, monthlyFee: 900, toronto: false });
    expect(noFee?.verdict).toBe("fits");
    expect(fee?.verdict).toBe("over_income");
  });

  it("pays cash when the savings cover the whole price", () => {
    expect(homeFit({ ...family, savings: 2_000_000 }, { price: 600_000, ratePct: RATE, taxAnnual: null, monthlyFee: null, toronto: true })).toMatchObject({
      verdict: "fits",
      monthlyMortgage: 0,
      downPct: 100,
    });
  });

  it("gives no verdict without a price or a sane rate", () => {
    expect(home(null)).toBeNull();
    expect(home(0)).toBeNull();
    expect(home(600_000, { ratePct: 0 })).toBeNull();
    expect(home(600_000, { ratePct: 40 })).toBeNull();
  });
});

describe("budgetMoney", () => {
  it("prints short money without a $1000K", () => {
    expect([950, 812_345, 999_600, 1_250_000, 1_500_000, 12_400_000].map(budgetMoney)).toEqual([
      "$950",
      "$812K",
      "$1M",
      "$1.25M",
      "$1.5M",
      "$12M",
    ]);
  });
});
