import { describe, it, expect } from "vitest";
import { listingDays, marketDays } from "./listingCardData";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 6, 12);

describe("listingDays", () => {
  it("counts from the current listing's start, not the stale sync-time field", () => {
    expect(listingDays({ EntryTimestamp: now - 101 * DAY - 5_000, calculatedDOM: 0 }, now)).toBe(101);
    expect(listingDays({ EntryTimestamp: now - 3_600_000, calculatedDOM: 40 }, now)).toBe(0);
  });

  it("falls back to calculatedDOM when there is no entry time", () => {
    expect(listingDays({ calculatedDOM: 12 }, now)).toBe(12);
    expect(listingDays({}, now)).toBeUndefined();
  });

  it("never goes negative on a clock skew", () => {
    expect(listingDays({ EntryTimestamp: now + DAY }, now)).toBe(0);
  });
});

describe("marketDays", () => {
  const now = Date.UTC(2026, 11, 7);
  const daysAgo = (d: number) => now - d * 86_400_000;

  it("uses the listing age when TrueDom stopped counting (82 Dalhousie St: 893 vs 1,018)", () => {
    expect(marketDays({ TrueDom: 893, EntryTimestamp: daysAgo(1018) }, now)).toBe(1018);
  });

  it("keeps TrueDom when a relist makes it longer than the current listing", () => {
    expect(marketDays({ TrueDom: 727, EntryTimestamp: daysAgo(18) }, now)).toBe(727);
  });

  it("counts a home with TrueDom 0 by its listing age", () => {
    expect(marketDays({ TrueDom: 0, EntryTimestamp: daysAgo(40) }, now)).toBe(40);
  });

  it("is 0 with no data", () => {
    expect(marketDays({}, now)).toBe(0);
  });
});

describe("knownMarketDays / knownListingDays (follow-up to #762)", () => {
  const now = Date.UTC(2026, 11, 11);
  const daysAgo = (d: number) => now - d * 86_400_000;

  it("ignores a frozen calculatedDOM when the listing date is known", async () => {
    const { knownMarketDays, knownListingDays } = await import("./listingCardData");
    expect(knownListingDays({ EntryTimestamp: daysAgo(101), calculatedDOM: 0 }, now)).toBe(101);
    expect(knownMarketDays({ EntryTimestamp: daysAgo(101), calculatedDOM: 0 }, now)).toBe(101);
    // Days across relists win when higher than the current listing's age.
    expect(knownMarketDays({ TrueDom: 300, EntryTimestamp: daysAgo(40), calculatedDOM: 5 }, now)).toBe(300);
    // A stale TrueDom loses to the listing's own age.
    expect(knownMarketDays({ TrueDom: 893, EntryTimestamp: daysAgo(1018) }, now)).toBe(1018);
  });

  it("returns null when nothing is known, so the caller's fallback applies", async () => {
    const { knownMarketDays, knownListingDays } = await import("./listingCardData");
    expect(knownMarketDays({}, now)).toBeNull();
    expect(knownListingDays({}, now)).toBeNull();
    expect(knownMarketDays({ calculatedDOM: 12 }, now)).toBe(12);
  });
});
