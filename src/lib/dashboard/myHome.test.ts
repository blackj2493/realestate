import { describe, it, expect } from "vitest";
import {
  bedsBaths,
  cleanHomeInput,
  comparableSales,
  competitionFor,
  marketCityFor,
  homeFromRow,
  homeLabel,
  homeTypeOf,
  pickCommunity,
  priceChangeFor,
  type NearbySale,
} from "./myHome";
import { cohortForHome } from "./cardFacts";

describe("cleanHomeInput", () => {
  it("accepts an address with a civic number, a home type and optional beds", () => {
    expect(cleanHomeInput({ address: "  34 Circus Cres,  Brampton ", subType: "Townhouse", beds: 3 })).toEqual({
      address: "34 Circus Cres, Brampton",
      subType: "Townhouse",
      beds: 3,
    });
    expect(cleanHomeInput({ address: "12-2945 Thomas St, Mississauga", subType: "Condo Apartment", beds: "" })?.beds).toBeNull();
    expect(cleanHomeInput({ address: "86 - 2945 Thomas St", subType: "Condo Apartment" })?.address).toBe("86 - 2945 Thomas St");
  });

  it("rejects a street, a city, an unknown type or impossible beds", () => {
    expect(cleanHomeInput(null)).toBeNull();
    expect(cleanHomeInput({ address: "Circus Cres, Brampton", subType: "Detached" })).toBeNull();
    expect(cleanHomeInput({ address: "Brampton", subType: "Detached" })).toBeNull();
    expect(cleanHomeInput({ address: "34 Circus Cres", subType: "Castle" })).toBeNull();
    expect(cleanHomeInput({ address: "34 Circus Cres", subType: "Detached", beds: 2.5 })).toBeNull();
    expect(cleanHomeInput({ address: "34 Circus Cres", subType: "Detached", beds: 40 })).toBeNull();
    expect(cleanHomeInput({ address: "1".repeat(201), subType: "Detached" })).toBeNull();
  });
});

describe("homeFromRow", () => {
  it("reads a stored row and refuses a broken one", () => {
    const row = { address: "34 Circus Crescent", unit: null, city: "Brampton", city_region: "Northwest Brampton", postal: "L7A4V6", lat: 43.7, lng: -79.8, sub_type: "Townhouse", beds: 3 };
    expect(homeFromRow(row)).toMatchObject({ address: "34 Circus Crescent", cityRegion: "Northwest Brampton", subType: "Townhouse", beds: 3, unit: null });
    expect(homeFromRow({ ...row, sub_type: "Castle" })).toBeNull();
    expect(homeFromRow({ ...row, lat: "x" })).toBeNull();
    expect(homeFromRow(null)).toBeNull();
  });
});

describe("pickCommunity", () => {
  it("takes a clear majority of the nearest ten", () => {
    expect(pickCommunity(["A", "A", "B", "A", "A", "C"])).toBe("A");
  });

  it("returns null without a clear majority or with too few votes", () => {
    expect(pickCommunity(["A", "B", "A", "B"])).toBeNull();
    expect(pickCommunity(["A", "A"])).toBeNull();
    expect(pickCommunity([])).toBeNull();
  });

  it("ignores votes past the nearest ten", () => {
    expect(pickCommunity([...Array(6).fill("A"), ...Array(4).fill("B"), ...Array(20).fill("B")])).toBe("A");
  });
});

describe("homeTypeOf", () => {
  it("maps feed spellings onto the four home types", () => {
    expect(homeTypeOf("Detached")).toBe("Detached");
    expect(homeTypeOf("Semi-Detached ")).toBe("Semi-Detached");
    expect(homeTypeOf("Att/Row/Townhouse")).toBe("Townhouse");
    expect(homeTypeOf("Condo Townhouse")).toBe("Townhouse");
    expect(homeTypeOf("Condo Apartment")).toBe("Condo Apartment");
    expect(homeTypeOf("Vacant Land")).toBeNull();
    expect(homeTypeOf(null)).toBeNull();
  });
});

describe("comparableSales", () => {
  const sale = (id: string, address: string, subType: string, beds: number | null, soldDateMs: number, closePrice = 800_000): NearbySale => ({
    id, address, closePrice, soldDateMs, subType, beds, baths: 2, brokerage: "Some Realty Inc., Brokerage",
  });
  const home = { address: "34 Circus Crescent", subType: "Townhouse" as const, beds: 3 };

  it("keeps same type, beds within one, newest first, at most three", () => {
    const out = comparableSales(
      [
        sale("a", "23 Circus Cres", "Att/Row/Townhouse", 3, 5),
        sale("b", "1 Block Rd", "Detached", 3, 9),
        sale("c", "9 Sail Ct", "Att/Row/Townhouse", 5, 8),
        sale("d", "4 Pearman Cres", "Condo Townhouse", 2, 7),
        sale("e", "7 Pearman Cres", "Att/Row/Townhouse", null, 6),
        sale("f", "8 Pearman Cres", "Att/Row/Townhouse", 4, 1),
      ],
      home
    );
    expect(out.map((s) => s.id)).toEqual(["d", "e", "a"]);
  });

  it("never lists the owner's own sale, however the street is spelled", () => {
    const out = comparableSales([sale("own", "34 Circus Cres", "Att/Row/Townhouse", 3, 9), sale("x", "36 Circus Cres", "Att/Row/Townhouse", 3, 8)], home);
    expect(out.map((s) => s.id)).toEqual(["x"]);
  });

  it("pools every bedroom count when the owner gave none, and drops zero prices", () => {
    const out = comparableSales([sale("a", "1 A St", "Detached", 6, 2), sale("b", "2 A St", "Detached", 1, 1, 0)], { ...home, subType: "Detached", beds: null });
    expect(out.map((s) => s.id)).toEqual(["a"]);
  });
});

describe("cohortForHome", () => {
  it("builds the card cohort without needing a price", () => {
    const c = cohortForHome({ cityRegion: "Northwest Brampton", postalCode: "L7A 4V6", subType: "Townhouse", beds: 3 }, Date.parse("2026-12-10T12:00:00Z"));
    expect(c).toMatchObject({ fsa: "L7A", bedsMin: 2, bedsMax: 4, cutoff: "2025-12-10" });
    expect(c?.regions[0]).toBe("Northwest Brampton");
    expect(c?.subTypes).toContain("Att/Row/Townhouse");
  });

  it("falls back to the FSA alone, and gives up with neither key", () => {
    expect(cohortForHome({ cityRegion: null, postalCode: "L7A4V6", subType: "Detached", beds: null }, 0)?.regions).toEqual([]);
    expect(cohortForHome({ cityRegion: null, postalCode: null, subType: "Detached", beds: null }, 0)).toBeNull();
  });
});

describe("labels", () => {
  it("reads naturally", () => {
    expect(homeLabel({ subType: "Semi-Detached", beds: 1 })).toBe("Semi-detached, 1 bedroom");
    expect(homeLabel({ subType: "Condo Apartment", beds: null })).toBe("Condo apartment");
    expect(bedsBaths(3, null)).toBe("3 bd");
    expect(bedsBaths(null, null)).toBe("");
  });
});

describe("competitionFor", () => {
  const mix = [
    { label: "Detached", count: 20, medianAsking: 1_100_000, medianDaysListed: 30 },
    { label: "Condo Townhouse", count: 4, medianAsking: 700_000, medianDaysListed: 50 },
    { label: "Att/Row/Townhouse", count: 9, medianAsking: 820_000, medianDaysListed: 21 },
  ];

  it("uses the biggest slice of the home's type, whole", () => {
    expect(competitionFor(mix, "Townhouse", 41)).toEqual({ count: 9, medianAsking: 820_000, medianDaysListed: 21, nearest100: false, homes: [] });
    expect(competitionFor(mix, "Detached", 41)?.count).toBe(20);
  });

  it("is null when nothing like it is for sale, and flags a sample of the nearest 100", () => {
    expect(competitionFor(mix, "Condo Apartment", 41)).toBeNull();
    expect(competitionFor(mix, "Detached", 340)?.nearest100).toBe(true);
  });
});

describe("competitionFor cards", () => {
  const mix = [{ label: "Detached", count: 3, medianAsking: 900_000, medianDaysListed: 10 }];
  const l = (id: string, subType: string | null, price = 900_000) => ({
    id, subType, price, address: `${id} Main St`, beds: 4, baths: 3, dom: 5, imageUrl: null, brokerage: "X Realty",
  });

  it("keeps the nearest homes of the same type, at most six, without the sub-type field", () => {
    const listings = [l("a", "Detached"), l("b", "Condo Apartment"), l("c", "Detached", 0), ...["d", "e", "f", "g", "h", "i", "j"].map((id) => l(id, "Detached"))];
    const homes = competitionFor(mix, "Detached", 3, listings)!.homes;
    expect(homes.map((h) => h.id)).toEqual(["a", "d", "e", "f", "g", "h"]);
    expect(homes[0]).not.toHaveProperty("subType");
    expect(homes[0].brokerage).toBe("X Realty");
  });
});

describe("marketCityFor", () => {
  it("files an OREB area under Ottawa, whatever the geocoder's city", () => {
    expect(marketCityFor({ city: "Nepean", cityRegion: "7711 - Barrhaven - Half Moon Bay" })).toBe("Ottawa");
    expect(marketCityFor({ city: "Brampton", cityRegion: "Northwest Brampton" })).toBe("Brampton");
    expect(marketCityFor({ city: "Hamilton", cityRegion: null })).toBe("Hamilton");
  });
});

describe("priceChangeFor", () => {
  const ch = (pct: number) => ({ pct, significant: true });
  const cities = [
    { city: "Hamilton", slug: "hamilton", all: ch(-5), byType: { detached: ch(-6.8), semiTown: null, condoApt: ch(-9) } },
  ];

  it("picks the home's type, matching the city without case", () => {
    expect(priceChangeFor(cities, "hamilton", "Detached")).toEqual({ city: "Hamilton", slug: "hamilton", pct: -6.8, significant: true, what: "detached homes" });
  });

  it("falls back to all homes when the type has no figure, and is null for an unpublished city", () => {
    expect(priceChangeFor(cities, "Hamilton", "Townhouse")).toMatchObject({ pct: -5, what: "homes" });
    expect(priceChangeFor(cities, "Woodstock", "Detached")).toBeNull();
  });
});
