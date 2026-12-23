import { describe, expect, it } from "vitest";
import { saleProceeds } from "./saleProceeds";

const base = { price: 800_000, mortgage: 400_000, penalty: 0, commissionPct: 4, legal: 1_800, discharge: 400, other: 0 };

describe("saleProceeds", () => {
  it("takes the mortgage, commission, HST on commission and closing costs off the price", () => {
    // 32,000 + 4,160 HST + 1,800 + 400 = 38,360
    expect(saleProceeds(base)).toEqual({ commission: 32_000, commissionHst: 4_160, sellingCosts: 38_360, net: 361_640 });
  });
  it("counts the penalty and other costs", () => {
    expect(saleProceeds({ ...base, penalty: 12_000, other: 3_000 }).net).toBe(346_640);
  });
  it("goes negative when the sale does not cover the mortgage", () => {
    expect(saleProceeds({ ...base, mortgage: 790_000 }).net).toBe(-28_360);
  });
  it("treats blank, negative and broken input as zero", () => {
    expect(saleProceeds({ price: 500_000, mortgage: -5, penalty: NaN, commissionPct: 0, legal: 0, discharge: 0, other: Infinity }).net).toBe(500_000);
  });
});
