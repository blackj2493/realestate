import { describe, it, expect } from "vitest";
import {
  countNewListings,
  dedupeByListing,
  sinceWords,
  todayDateline,
  todayHeadline,
  todaySummary,
  torontoDaysBetween,
} from "./today";

// 2026-12-10 is a Thursday. 15:00 UTC = 10:00 in Toronto (EST, UTC-5).
const NOW = Date.parse("2026-12-10T15:00:00Z");

describe("torontoDaysBetween", () => {
  it("counts calendar days in Toronto, not 24h windows", () => {
    // 23:30 Toronto on Dec 9 is 04:30 UTC on Dec 10 — still "yesterday" in Toronto.
    expect(torontoDaysBetween(Date.parse("2026-12-10T04:30:00Z"), NOW)).toBe(1);
    expect(torontoDaysBetween(Date.parse("2026-12-10T05:30:00Z"), NOW)).toBe(0);
  });

  it("is DST-safe across the November change", () => {
    const before = Date.parse("2026-10-31T16:00:00Z"); // Sat Oct 31, noon EDT
    const after = Date.parse("2026-11-02T17:00:00Z"); // Mon Nov 2, noon EST
    expect(torontoDaysBetween(before, after)).toBe(2);
  });
});

describe("sinceWords", () => {
  it("names the day the user lived through", () => {
    expect(sinceWords(Date.parse("2026-12-10T13:00:00Z"), NOW)).toBe("earlier today");
    expect(sinceWords(Date.parse("2026-12-09T20:00:00Z"), NOW)).toBe("yesterday");
    expect(sinceWords(Date.parse("2026-12-07T20:00:00Z"), NOW)).toBe("Monday");
    expect(sinceWords(Date.parse("2026-11-30T20:00:00Z"), NOW)).toBe("Nov 30");
  });

  it("treats a cutoff in the future (fast clock on another device) as earlier today", () => {
    expect(sinceWords(NOW + 3_600_000, NOW)).toBe("earlier today");
  });
});

describe("todayDateline", () => {
  it("prints the Toronto date in caps", () => {
    expect(todayDateline(NOW)).toBe("THU, DEC 10");
  });

  it("uses Toronto's date when UTC has already rolled over", () => {
    expect(todayDateline(Date.parse("2026-12-11T03:00:00Z"))).toBe("THU, DEC 10");
  });
});

describe("todayHeadline", () => {
  const counts = (updates: number, newListings: number, newIsFloor = false) => ({ updates, newListings, newIsFloor });
  const monday = { kind: "returning" as const, sinceMs: Date.parse("2026-12-07T20:00:00Z") };

  it("counts changes since the last visit", () => {
    expect(todayHeadline(monday, counts(2, 3), NOW)).toBe("5 changes since Monday");
    expect(todayHeadline(monday, counts(1, 0), NOW)).toBe("1 change since Monday");
  });

  it("marks a capped count with a plus and keeps the plural", () => {
    expect(todayHeadline(monday, counts(0, 1, true), NOW)).toBe("1+ changes since Monday");
    expect(todayHeadline(monday, counts(1, 1200, true), NOW)).toBe("1,201+ changes since Monday");
  });

  it("says plainly when nothing changed", () => {
    expect(todayHeadline(monday, counts(0, 0), NOW)).toBe("No changes since Monday");
  });

  it("has its own wording for a first visit and for a signed-out visitor", () => {
    expect(todayHeadline({ kind: "firstVisit" }, counts(0, 4), NOW)).toBe("New in the last 7 days");
    expect(todayHeadline({ kind: "firstVisit" }, counts(0, 0), NOW)).toBe("Nothing new in the last 7 days");
    expect(todayHeadline({ kind: "signedOut", city: "Toronto" }, counts(0, 9), NOW)).toBe("New in Toronto this week");
    expect(todayHeadline({ kind: "signedOut", city: "Toronto" }, counts(0, 0), NOW)).toBe("Nothing new in Toronto this week");
  });
});

describe("todaySummary", () => {
  it("joins the parts that exist", () => {
    expect(todaySummary({ updates: 2, newListings: 14, newIsFloor: false })).toBe("2 saved-home updates · 14 new listings");
    expect(todaySummary({ updates: 1, newListings: 0, newIsFloor: false })).toBe("1 saved-home update");
    expect(todaySummary({ updates: 0, newListings: 30, newIsFloor: true })).toBe("30+ new listings");
    expect(todaySummary({ updates: 0, newListings: 0, newIsFloor: false })).toBe("");
  });
});

describe("dedupeByListing", () => {
  it("keeps one row per listing, under its most urgent signal, in first-seen order", () => {
    const out = dedupeByListing([
      { listingKey: "A", priority: 4, tag: "new" },
      { listingKey: "B", priority: 2, tag: "drop" },
      { listingKey: "A", priority: 1, tag: "relisted" },
      { listingKey: "B", priority: 3, tag: "stale" },
    ]);
    expect(out.map((i) => `${i.listingKey}:${i.tag}`)).toEqual(["A:relisted", "B:drop"]);
  });

  it("returns an empty list for no input", () => {
    expect(dedupeByListing([])).toEqual([]);
  });
});

describe("countNewListings", () => {
  const page = 10;

  it("is exact when every page came back incomplete-free", () => {
    expect(countNewListings([{ returned: 4, found: 4, pageSize: page }, { returned: 2, found: 2, pageSize: page }], 5))
      .toEqual({ count: 5, isFloor: false });
  });

  it("uses the engine total for a single capped region, less dropped saved homes", () => {
    expect(countNewListings([{ returned: 10, found: 37, pageSize: page }], 9)).toEqual({ count: 36, isFloor: false });
  });

  it("never adds overlapping regions: the largest total is a floor", () => {
    // City (37) and a neighbourhood inside it (12): the sum (49) would double-count.
    expect(countNewListings([{ returned: 10, found: 37, pageSize: page }, { returned: 10, found: 12, pageSize: page }], 14))
      .toEqual({ count: 37, isFloor: true });
  });

  it("falls back to the page and marks a floor when the total is missing or nonsense", () => {
    expect(countNewListings([{ returned: 10, found: undefined, pageSize: page }], 10)).toEqual({ count: 10, isFloor: true });
    expect(countNewListings([{ returned: 10, found: 3, pageSize: page }], 10)).toEqual({ count: 10, isFloor: true });
  });

  it("treats a full page whose total equals the page as complete", () => {
    expect(countNewListings([{ returned: 10, found: 10, pageSize: page }], 10)).toEqual({ count: 10, isFloor: false });
  });

  it("handles no regions", () => {
    expect(countNewListings([], 0)).toEqual({ count: 0, isFloor: false });
  });
});
