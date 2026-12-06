import { describe, it, expect } from "vitest";
import { LEADERBOARDS, leaderboardBySlug, leaderboardFilter, leaderboardPath, priceCut } from "./leaderboards";

describe("listing leaderboards", () => {
  it("builds paths and finds boards by slug", () => {
    const b = leaderboardBySlug("longest-on-market")!;
    expect(leaderboardPath("mississauga", b)).toBe("/property/on/mississauga/longest-on-market");
    expect(leaderboardBySlug("best-deals")).toBeNull();
  });

  it("filters to homes with the metric, without placeholder prices or land", () => {
    for (const b of LEADERBOARDS) {
      const f = leaderboardFilter(b);
      expect(f).toContain(b.metricFilter);
      expect(f).toMatch(/ListPrice:>=\d{4,}/);
      expect(f).toContain("`Vacant Land`");
    }
  });

  it("measures the cut from the first asking price", () => {
    expect(priceCut({ ListPrice: 3_989_000, TotalPriceDrop: 1_299_000 })).toEqual({
      firstAsk: 5_288_000,
      drop: 1_299_000,
      pct: (1_299_000 / 5_288_000) * 100,
    });
    expect(priceCut({ ListPrice: 500_000, TotalPriceDrop: 0 })).toBeNull();
    expect(priceCut({ ListPrice: 500_000 })).toBeNull();
  });
});
