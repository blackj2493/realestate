import { describe, it, expect } from "vitest";
import { detectPropertyBadges } from "./AlphaBadge";

// Follow-up to #762: calculatedDOM is 0 on ~14k docs (frozen at first sync), which put a NEW
// badge on homes listed for months.
describe("detectPropertyBadges NEW badge", () => {
  const ago = (d: number) => Date.now() - d * 86_400_000;
  const isNew = (p: Parameters<typeof detectPropertyBadges>[0]) => detectPropertyBadges(p).some((b) => b.variant === "new-listing");

  it("uses the listing date, not the frozen calculatedDOM", () => {
    expect(isNew({ calculatedDOM: 0, EntryTimestamp: ago(101) })).toBe(false);
    expect(isNew({ calculatedDOM: 40, EntryTimestamp: ago(3) })).toBe(true);
  });

  it("shows no NEW badge when the age is unknown", () => {
    expect(isNew({})).toBe(false);
    expect(isNew({ DaysOnMarket: 2 })).toBe(true);
  });
});
