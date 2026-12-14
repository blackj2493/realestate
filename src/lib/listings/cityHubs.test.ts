import { describe, it, expect, vi, beforeEach } from "vitest";

const searchListings = vi.fn();
vi.mock("@/lib/typesense/client", () => ({ searchListings: (...a: unknown[]) => searchListings(...a) }));

import { citiesForHubSlug, cityFilterClause } from "./cityHubs";
import { OTTAWA_AREAS } from "@/lib/dashboard/ottawaAreas";

const facet = (City: Record<string, number>) => ({ facetDistribution: { City } });

describe("citiesForHubSlug", () => {
  beforeEach(() => searchListings.mockReset());

  it("groups Toronto districts by their slug", async () => {
    searchListings.mockResolvedValue(facet({ "Toronto C01": 10, "Toronto W05": 5, Mississauga: 7 }));
    const r = await citiesForHubSlug("toronto", "TransactionType:=`For Sale` && toronto-test");
    expect(r.cities.sort()).toEqual(["Toronto C01", "Toronto W05"]);
    expect(r.total).toBe(15);
  });

  it("gives the Ottawa hub every Ottawa area, also the ones the facet cut off", async () => {
    searchListings.mockResolvedValue(facet({ Kanata: 40, Barrhaven: 30, Mississauga: 7 }));
    const r = await citiesForHubSlug("ottawa", "TransactionType:=`For Sale` && ottawa-test");
    expect(r.total).toBe(70);
    expect(new Set(r.cities)).toEqual(new Set(OTTAWA_AREAS));
    expect(r.cities).not.toContain("Mississauga");
  });

  it("keeps an area hub on its own slug", async () => {
    searchListings.mockResolvedValue(facet({ Kanata: 40, Barrhaven: 30 }));
    const r = await citiesForHubSlug("kanata", "TransactionType:=`For Sale` && kanata-test");
    expect(r).toEqual({ cities: ["Kanata"], total: 40 });
  });

});

describe("cityFilterClause", () => {
  it("uses one IN operation for a group, so Ottawa's 51 areas stay under Typesense's 100", () => {
    expect(cityFilterClause([])).toBe("");
    expect(cityFilterClause(["Kanata"])).toBe("City:=`Kanata`");
    expect(cityFilterClause(["Toronto C01", "Toronto W05"])).toBe("City:=[`Toronto C01`, `Toronto W05`]");
    expect(cityFilterClause(OTTAWA_AREAS as string[]).match(/City:=/g)).toHaveLength(1);
  });
});
