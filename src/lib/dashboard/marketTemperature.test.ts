import { describe, it, expect } from "vitest";
import {
  buildTemperature,
  chartSegments,
  chartY,
  cleanMonths,
  monthLabel,
  rollingPoints,
  temperatureFrom,
  temperatureSentence,
  verdictOf,
  VOW_SALES_CAPTURE,
} from "./marketTemperature";

// Real prod counts (2026-12-10), Toronto and East Gwillimbury.
const toronto = [
  ["2026-04-01", 2249, 4876], ["2026-05-01", 2211, 5358], ["2026-06-01", 2136, 5553], ["2026-07-01", 2243, 4765],
  ["2026-08-01", 1805, 4072], ["2026-09-01", 2011, 6233], ["2026-10-01", 2189, 5151], ["2026-11-01", 1736, 3713],
].map(([month, sales, new_listings]) => ({ month, sales, new_listings }));
const eastG = [
  ["2026-04-01", 40, 102], ["2026-05-01", 30, 111], ["2026-06-01", 37, 117], ["2026-07-01", 45, 100],
  ["2026-08-01", 30, 105], ["2026-09-01", 33, 126], ["2026-10-01", 31, 89], ["2026-11-01", 18, 74],
].map(([month, sales, new_listings]) => ({ month, sales, new_listings }));

describe("verdictOf", () => {
  it("uses CREA's bands", () => {
    expect(verdictOf(39.9)).toBe("buyers");
    expect(verdictOf(40)).toBe("balanced");
    expect(verdictOf(60)).toBe("balanced");
    expect(verdictOf(60.1)).toBe("sellers");
    expect(verdictOf(null)).toBeNull();
    expect(verdictOf(NaN)).toBeNull();
  });
});

describe("buildTemperature on real data", () => {
  it("reads Toronto as balanced once sales are corrected for the VOW undercount", () => {
    const t = buildTemperature(toronto);
    // Sep–Nov: 5,936 sales / 15,097 new = 39.3% raw → 46.3% corrected.
    expect(t.current?.month).toBe("2026-11-01");
    expect(t.current?.snlr).toBeCloseTo((5936 / VOW_SALES_CAPTURE / 15097) * 100, 1);
    expect(t.verdict).toBe("balanced");
    expect(t.points).toHaveLength(6); // Jun..Nov windows from an April floor
  });

  it("reads East Gwillimbury as a buyer's market", () => {
    const t = buildTemperature(eastG);
    expect(t.verdict).toBe("buyers");
    expect(temperatureSentence(t)).toMatch(/buyer's/);
  });
});

describe("cleanMonths", () => {
  it("drops months before the data floor, bad rows and duplicates, and sorts", () => {
    const out = cleanMonths([
      { month: "2025-10-01", sales: 1843, new_listings: 65 }, // before the floor: listings incomplete
      { month: "2026-05-01T00:00:00.000Z", sales: 2, new_listings: 3 },
      { month: "2026-04-01", sales: "x", new_listings: 3 },
      { month: "2026-04-01", sales: 1, new_listings: -3 },
      { month: "nonsense", sales: 1, new_listings: 3 },
      { month: "2026-05-01", sales: 5, new_listings: 9 }, // later duplicate wins
    ]);
    expect(out).toEqual([{ month: "2026-05-01", sales: 5, newListings: 9 }]);
    expect(cleanMonths(null)).toEqual([]);
    expect(cleanMonths({})).toEqual([]);
  });
});

describe("rollingPoints", () => {
  it("never stitches a window across a missing month", () => {
    const pts = rollingPoints(cleanMonths([
      { month: "2026-04-01", sales: 50, new_listings: 100 },
      { month: "2026-05-01", sales: 50, new_listings: 100 },
      { month: "2026-07-01", sales: 50, new_listings: 100 }, // June missing
      { month: "2026-08-01", sales: 50, new_listings: 100 },
      { month: "2026-09-01", sales: 50, new_listings: 100 },
    ]));
    expect(pts.map((p) => p.month)).toEqual(["2026-09-01"]);
  });

  it("leaves a thin window undrawn", () => {
    const pts = rollingPoints(cleanMonths([
      { month: "2026-04-01", sales: 4, new_listings: 9 },
      { month: "2026-05-01", sales: 4, new_listings: 9 },
      { month: "2026-06-01", sales: 4, new_listings: 9 },
    ]));
    expect(pts).toHaveLength(1);
    expect(pts[0].snlr).toBeNull();
    expect(buildTemperature([{ month: "2026-04-01", sales: 4, new_listings: 9 }, { month: "2026-05-01", sales: 4, new_listings: 9 }, { month: "2026-06-01", sales: 4, new_listings: 9 }]).verdict).toBeNull();
  });
});

describe("trend and sentence", () => {
  const mk = (s1: number, s2: number) => [
    ...[4, 5, 6].map((m) => ({ month: `2026-0${m}-01`, sales: s1, new_listings: 100 })),
    ...[7, 8, 9].map((m) => ({ month: `2026-0${m}-01`, sales: s2, new_listings: 100 })),
  ];

  it("says a market moved between bands", () => {
    const t = buildTemperature(mk(45, 30)); // 52.9% → 35.3%
    expect(t.previousVerdict).toBe("balanced");
    expect(t.verdict).toBe("buyers");
    expect(t.trend).toBe("cooling");
    expect(temperatureSentence(t)).toBe("Moved from balanced to buyer's in the last 3 months. Buyers have room to negotiate.");
  });

  it("says heating within a band", () => {
    const t = buildTemperature(mk(36, 42)); // 42.4% → 49.4%
    expect(t.verdict).toBe("balanced");
    expect(temperatureSentence(t)).toBe("Still balanced, but heating up. Neither side has the edge.");
  });

  it("has a no-data sentence", () => {
    expect(temperatureSentence(buildTemperature([]))).toMatch(/Too few sales/);
  });
});

describe("chart helpers", () => {
  it("clamps y to the 20–80% axis", () => {
    expect(chartY(80, 100)).toBe(0);
    expect(chartY(20, 100)).toBe(100);
    expect(chartY(95, 100)).toBe(0);
    expect(chartY(5, 100)).toBe(100);
    expect(chartY(50, 100)).toBe(50);
  });

  it("splits the line at a thin window", () => {
    const segs = chartSegments(
      [
        { month: "a", snlr: 50, sales: 0, newListings: 0 },
        { month: "b", snlr: 52, sales: 0, newListings: 0 },
        { month: "c", snlr: null, sales: 0, newListings: 0 },
        { month: "d", snlr: 40, sales: 0, newListings: 0 },
      ],
      300,
      100
    );
    expect(segs).toHaveLength(2);
    expect(segs[0].split(" ")).toHaveLength(2);
    expect(chartSegments([], 300, 100)).toEqual([]);
  });

  it("formats months and the RPC start date", () => {
    expect(monthLabel("2026-11-01")).toBe("Nov 2026");
    expect(temperatureFrom(Date.parse("2026-12-10T12:00:00Z"))).toBe("2026-04-01"); // floored
    expect(temperatureFrom(Date.parse("2028-03-15T12:00:00Z"))).toBe("2027-01-01");
  });
});
