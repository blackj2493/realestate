import { describe, it, expect } from "vitest";
import { listingDays } from "./listingCardData";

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
