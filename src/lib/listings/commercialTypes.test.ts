import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/typesense/client", () => ({ searchListings: vi.fn() }));

import { searchListings } from "@/lib/typesense/client";
import { COMMERCIAL_TYPE_OPTIONS } from "@/lib/filters/fundamentals";
import { COMMERCIAL_SECTIONS, countLabel, loadSection, medianRanks, sectionCounts, sectionFilter } from "./commercialTypes";

const [storefronts, offices] = COMMERCIAL_SECTIONS;

/** Serves `prices` the way Typesense does: count, ranked single rows, or the card list. */
function serve(prices: number[]) {
  vi.mocked(searchListings).mockImplementation(async (o) => {
    const real = prices.filter((p) => !o.rawFilterBy?.includes("ListPrice:>=10000") || p >= 10_000);
    const sorted = o.sortBy === "ListPrice" ? [...real].sort((a, b) => a - b) : real;
    const per = o.perPage ?? 20;
    const rows = o.countOnly ? [] : sorted.slice(((o.page ?? 1) - 1) * per, (o.page ?? 1) * per);
    return { listings: rows.map((ListPrice) => ({ ListPrice })), totalFound: real.length } as never;
  });
}

beforeEach(() => vi.clearAllMocks());

describe("commercial sections", () => {
  it("puts every commercial type the feed uses in exactly one section", () => {
    const used = COMMERCIAL_SECTIONS.flatMap((s) => [...s.subTypes] as string[]).sort();
    expect(used).toEqual(COMMERCIAL_TYPE_OPTIONS.map((o) => o.value).sort());
  });

  it("sums the types of a section and drops empty sections", () => {
    const got = sectionCounts({ "Commercial Retail": 5, "Store W Apt/Office": 2, Office: 3 });
    expect(got.map((s) => [s.section.id, s.count])).toEqual([["storefronts", 7], ["offices", 3]]);
  });

  it("quotes type names that hold spaces and slashes", () => {
    expect(sectionFilter(storefronts)).toBe("PropertySubType:=[`Commercial Retail`, `Store W Apt/Office`]");
  });

  it("uses the singular for one listing", () => {
    expect(countLabel(offices, 1)).toBe("1 office");
    expect(countLabel(offices, 3)).toBe("3 offices");
  });
});

describe("median asking price", () => {
  it("ranks the middle", () => {
    expect(medianRanks(5)).toEqual([3]);
    expect(medianRanks(6)).toEqual([3, 4]);
    expect(medianRanks(0)).toEqual([]);
  });

  it("leaves out placeholder prices but still shows those listings", async () => {
    serve([1, 25, 100_000, 200_000, 300_000, 400_000, 500_000, 600_000]);
    const got = await loadSection("City:=X", offices, 8);
    expect(got.median).toBe(350_000);
    expect(got.listings).toHaveLength(8);
  });

  it("gives no median on a small count", async () => {
    serve([100_000, 200_000, 300_000, 400_000]);
    expect((await loadSection("City:=X", offices, 4)).median).toBeNull();
  });

  it("still shows the listings when the median search fails", async () => {
    vi.mocked(searchListings).mockImplementation(async (o) => {
      if (o.countOnly) throw new Error("down");
      return { listings: [{ id: "a" }], totalFound: 1 } as never;
    });
    const got = await loadSection("City:=X", offices, 1);
    expect(got.listings).toHaveLength(1);
    expect(got.median).toBeNull();
  });
});
