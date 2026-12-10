import { describe, it, expect } from "vitest";
import {
  bedsWindow,
  cohortFor,
  monthlyCost,
  pickRange,
  rangeBar,
  rangeCutoff,
  rangeVerdict,
  shortMoney,
  usableAnnualTax,
  usableMonthlyFee,
  type RangeRow,
} from "./cardFacts";
import { calculateCanadianMonthlyMortgage } from "@/lib/finance/canadianMortgage";

describe("monthlyCost", () => {
  it("is mortgage (20% down, 25y, Canadian compounding) + tax + fee", () => {
    const c = monthlyCost({ price: 800_000, ratePct: 4.5, taxAnnual: 6_000, monthlyFee: 550 })!;
    const mortgage = calculateCanadianMonthlyMortgage(640_000, 0.045, 300);
    expect(c.mortgage).toBe(Math.round(mortgage));
    expect(c.tax).toBe(500);
    expect(c.fee).toBe(550);
    expect(c.total).toBe(Math.round(mortgage + 500 + 550));
    expect(c.taxMissing).toBe(false);
  });

  it("drops an implausible tax and says so, instead of printing a wrong total", () => {
    const tiny = monthlyCost({ price: 900_000, ratePct: 4.5, taxAnnual: 4 })!;
    const huge = monthlyCost({ price: 900_000, ratePct: 4.5, taxAnnual: 400_000 })!;
    for (const c of [tiny, huge]) {
      expect(c.tax).toBeNull();
      expect(c.taxMissing).toBe(true);
      expect(c.total).toBe(c.mortgage);
    }
  });

  it("drops a fee that looks yearly or absurd, keeps a normal one", () => {
    expect(monthlyCost({ price: 500_000, ratePct: 4.5, monthlyFee: 7_200 })!.fee).toBeNull();
    expect(monthlyCost({ price: 500_000, ratePct: 4.5, monthlyFee: "$612.40" })!.fee).toBe(612);
  });

  it("returns null for commercial, land, parking and lockers, but not for homes or multiplexes", () => {
    for (const t of ["Industrial", "Office", "Commercial Retail", "Land", "Vacant Land", "Parking Space", "Locker", "Farm"]) {
      expect(monthlyCost({ price: 900_000, ratePct: 4.5, subType: t })).toBeNull();
    }
    for (const t of ["Detached", "Condo Apartment", "Triplex", "Semi-Detached", undefined, "Highland Cottage"]) {
      expect(monthlyCost({ price: 900_000, ratePct: 4.5, subType: t })).not.toBeNull();
    }
  });

  it("returns null for leases, junk prices and bad rates", () => {
    expect(monthlyCost({ price: 2_800, ratePct: 4.5 })).toBeNull();
    expect(monthlyCost({ price: 900_000, ratePct: 4.5, forLease: true })).toBeNull();
    expect(monthlyCost({ price: null, ratePct: 4.5 })).toBeNull();
    expect(monthlyCost({ price: 900_000, ratePct: 0 })).toBeNull();
    expect(monthlyCost({ price: 900_000, ratePct: 99 })).toBeNull();
    expect(monthlyCost({ price: "abc", ratePct: 4.5 })).toBeNull();
  });
});

describe("usable inputs", () => {
  it("bounds tax to 0.1%–3% of price a year", () => {
    expect(usableAnnualTax(999, 1_000_000)).toBeNull();
    expect(usableAnnualTax(1_000, 1_000_000)).toBe(1_000);
    expect(usableAnnualTax(30_000, 1_000_000)).toBe(30_000);
    expect(usableAnnualTax(30_001, 1_000_000)).toBeNull();
    expect(usableAnnualTax(5_000, 0)).toBeNull();
  });

  it("bounds the fee to 0.5% of price a month", () => {
    expect(usableMonthlyFee(2_500, 500_000)).toBe(2_500);
    expect(usableMonthlyFee(2_501, 500_000)).toBeNull();
    expect(usableMonthlyFee(0, 500_000)).toBeNull();
  });
});

const row = (rung: "community" | "fsa", n: number, q: (number | null)[]): RangeRow => ({
  rung, n, p10: q[0], p25: q[1], p50: q[2], p75: q[3], p90: q[4],
});

describe("pickRange", () => {
  it("prefers the community rung when it has enough sales", () => {
    const r = pickRange([row("community", 5, [560e3, 580e3, 599e3, 640e3, 673e3]), row("fsa", 75, [5e5, 6e5, 7e5, 9e5, 12e5])]);
    expect(r).toMatchObject({ rung: "community", n: 5, p50: 599e3 });
  });

  it("falls back to the FSA when the community is thin", () => {
    expect(pickRange([row("community", 4, [1, 2, 3, 4, 5]), row("fsa", 45, [1.4e6, 1.5e6, 1.75e6, 2.2e6, 2.8e6])])?.rung).toBe("fsa");
  });

  it("rejects missing, unordered, non-positive or collapsed bands", () => {
    expect(pickRange(null)).toBeNull();
    expect(pickRange([])).toBeNull();
    expect(pickRange([row("community", 9, [null, 2, 3, 4, 5])])).toBeNull();
    expect(pickRange([row("community", 9, [5, 4, 3, 2, 1])])).toBeNull();
    expect(pickRange([row("community", 9, [0, 1, 2, 3, 4])])).toBeNull();
    expect(pickRange([row("community", 9, [7e5, 7e5, 7e5, 7e5, 7e5])])).toBeNull();
  });
});

describe("rangeVerdict and rangeBar", () => {
  const range = pickRange([row("community", 20, [1.45e6, 1.5e6, 1.6e6, 1.65e6, 1.7e6])])!;

  it("calls out only the tails", () => {
    expect(rangeVerdict(1.6e6, range)).toBe("inside");
    expect(rangeVerdict(1.45e6, range)).toBe("inside");
    expect(rangeVerdict(1.7e6, range)).toBe("inside");
    expect(rangeVerdict(1.71e6, range)).toBe("above");
    expect(rangeVerdict(1.2e6, range)).toBe("below");
  });

  it("keeps the dot on the bar even far outside the band", () => {
    for (const ask of [1.6e6, 5e6, 2e5]) {
      const g = rangeBar(ask, range);
      expect(g.dot).toBeGreaterThanOrEqual(0);
      expect(g.dot).toBeLessThanOrEqual(100);
      expect(g.bandLeft).toBeLessThan(g.bandRight);
      expect(g.medianAt).toBeGreaterThan(g.bandLeft);
      expect(g.medianAt).toBeLessThan(g.bandRight);
    }
    expect(rangeBar(5e6, range).dot).toBeGreaterThan(rangeBar(5e6, range).bandRight);
  });
});

describe("small helpers", () => {
  it("bedsWindow is ±1 and empty when unknown", () => {
    expect(bedsWindow(3)).toEqual({ min: 2, max: 4 });
    expect(bedsWindow(0)).toEqual({ min: null, max: null });
    expect(bedsWindow(1)).toEqual({ min: 0, max: 2 });
    expect(bedsWindow(undefined)).toEqual({ min: null, max: null });
    expect(bedsWindow(99)).toEqual({ min: null, max: null });
  });

  it("rangeCutoff is 365 days back", () => {
    expect(rangeCutoff(Date.parse("2026-12-10T12:00:00Z"))).toBe("2025-12-10");
  });

  it("shortMoney formats K and M", () => {
    expect(shortMoney(849_400)).toBe("$849K");
    expect(shortMoney(1_250_000)).toBe("$1.25M");
    expect(shortMoney(1_200_000)).toBe("$1.2M");
    expect(shortMoney(2_000_000)).toBe("$2M");
  });
});

describe("cohortFor", () => {
  const NOW = Date.parse("2026-12-10T12:00:00Z");
  const base = {
    key: "X1", price: 624_900, city: "Overbrook - Castleheights and Area",
    cityRegion: "3504 - Castle Heights/Rideau High", subType: "Detached", beds: 4,
    postalCode: "K1K 2S1", taxAnnual: "5559", fee: null, forLease: false, active: true,
  };

  it("builds the community spellings, FSA, type variants and bedroom window", () => {
    expect(cohortFor(base, NOW)).toEqual({
      regions: ["3504 - Castle Heights/Rideau High", "Castle Heights/Rideau High"],
      fsa: "K1K",
      subTypes: ["Detached"],
      bedsMin: 3,
      bedsMax: 5,
      cutoff: "2025-12-10",
    });
  });

  it("pools townhouse spellings and works with only an FSA", () => {
    const c = cohortFor({ ...base, cityRegion: null, subType: "Att/Row/Townhouse" }, NOW)!;
    expect(c.regions).toEqual([]);
    expect(c.fsa).toBe("K1K");
    expect(c.subTypes).toContain("Condo Townhouse");
  });

  it("has no cohort for leases, sold, junk prices, commercial, or no geography", () => {
    expect(cohortFor({ ...base, forLease: true }, NOW)).toBeNull();
    expect(cohortFor({ ...base, active: false }, NOW)).toBeNull();
    expect(cohortFor({ ...base, price: 2_500 }, NOW)).toBeNull();
    expect(cohortFor({ ...base, subType: "Industrial" }, NOW)).toBeNull();
    expect(cohortFor({ ...base, subType: null }, NOW)).toBeNull();
    expect(cohortFor({ ...base, cityRegion: null, postalCode: "junk" }, NOW)).toBeNull();
  });

  it("drops the bedroom filter when beds are unknown", () => {
    const c = cohortFor({ ...base, beds: null }, NOW)!;
    expect(c.bedsMin).toBeNull();
    expect(c.bedsMax).toBeNull();
  });
});
