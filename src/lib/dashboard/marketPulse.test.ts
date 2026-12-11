import { describe, it, expect } from "vitest";
import { defaultPulseType, pulseFigures, pulseSentence, rollingSeries, shiftMonth } from "./marketPulse";

const pt = (month: string, medianPrice: number, sales: number) => ({ month, medianPrice, medianPpsf: null, sales });

/** 24 months, Dec 2024 .. Nov 2026, flat price with a noisy month every other month. */
function series(price = (i: number) => 700_000 + (i % 2 ? 60_000 : -60_000), sales = (i: number) => 20 + (i >= 12 ? 10 : 0)) {
  return Array.from({ length: 24 }, (_, i) => pt(shiftMonth("2024-12", i), price(i), sales(i)));
}

describe("shiftMonth", () => {
  it("crosses year ends both ways", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-11", 3)).toBe("2026-02");
    expect(shiftMonth("2026-11", -12)).toBe("2025-11");
  });
});

describe("rollingSeries", () => {
  it("smooths month-to-month mix swings, weighted by sales", () => {
    const r = rollingSeries([pt("2026-01", 600_000, 10), pt("2026-02", 800_000, 30), pt("2026-03", 600_000, 10)], "medianPrice");
    expect(r[0]).toBeNull(); // one month only
    expect(r[1]).toBe(750_000); // (600k*10 + 800k*30) / 40
    expect(r[2]).toBe(720_000); // (600k*10 + 800k*30 + 600k*10) / 50
  });

  it("matches months by label, not position, when a month is missing", () => {
    const r = rollingSeries([pt("2026-01", 600_000, 10), pt("2026-04", 900_000, 10)], "medianPrice");
    expect(r).toEqual([null, null]);
  });
});

describe("pulseFigures", () => {
  it("reads the flat noisy series as flat and sales as up", () => {
    const f = pulseFigures(series(), "medianPrice");
    expect(Math.abs(f.changePct!)).toBeLessThan(2);
    expect(f.salesPerMonth).toBe(30);
    expect(f.salesChangePct).toBe(50);
  });

  it("returns nulls without data, and no year-on-year without a year of data", () => {
    expect(pulseFigures([], "medianPrice").changePct).toBeNull();
    const f = pulseFigures(series().slice(-6), "medianPrice");
    expect(f.changePct).toBeNull();
    expect(f.salesChangePct).toBeNull();
    expect(f.latest).not.toBeNull();
  });
});

describe("pulseSentence", () => {
  it("says up/down, flat and the sales direction in plain words", () => {
    expect(pulseSentence({ latest: 1, changePct: -2.24, salesPerMonth: 30, salesChangePct: 31 }, "detached", "Barrhaven", "medianPrice")).toBe(
      "Detached prices in Barrhaven are down 2.2% from a year ago. More homes are selling than a year ago."
    );
    expect(pulseSentence({ latest: 1, changePct: 1.1, salesPerMonth: 30, salesChangePct: -4 }, "home", "Oakville", "medianPrice")).toBe(
      "Home prices in Oakville are about the same as a year ago. About as many homes are selling as a year ago."
    );
    expect(pulseSentence({ latest: null, changePct: null, salesPerMonth: null, salesChangePct: null }, "home", "X", "medianPrice")).toBeNull();
  });
});

describe("defaultPulseType", () => {
  it("opens on the user's single lens type, else All", () => {
    expect(defaultPulseType(["detached"])).toBe("detached");
    expect(defaultPulseType(["detached", "condo"])).toBe("");
    expect(defaultPulseType(["vacant"])).toBe("");
    expect(defaultPulseType(undefined)).toBe("");
  });
});
