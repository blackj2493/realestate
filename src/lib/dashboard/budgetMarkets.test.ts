import { describe, it, expect, vi, beforeEach } from "vitest";

const searchListings = vi.fn();
vi.mock("@/lib/typesense/client", () => ({ searchListings: (o: unknown) => searchListings(o) }));

import { budgetMapHref, fetchBudgetMarket, marketMaxPrice, typeMix } from "./budgetMarkets";
import type { Budget } from "./budget";
import { regionMapHref } from "./area";

const RATE = 4.69;
const buyer: Budget = { savings: 170_000, income: 350_000, monthlyDebts: 3_500, firstTime: false };

describe("typeMix", () => {
  it("names one type at 60% or more", () => {
    expect(typeMix({ Detached: 70, "Att/Row/Townhouse": 30 })).toBe("mostly detached");
  });

  it("joins the raw TRREB spellings of one type, including the trailing-space semi", () => {
    expect(typeMix({ "Semi-Detached ": 40, "Semi-Detached": 30, Detached: 30 })).toBe("mostly semis");
  });

  it("names two types when together they reach 60% and each is at least 20%", () => {
    expect(typeMix({ "Condo Apartment": 40, "Condo Townhouse": 25, Detached: 35 })).toBe(
      "mostly condos and detached"
    );
    expect(typeMix({ "Condo Apartment": 45, "Att/Row/Townhouse": 20, Detached: 10, Link: 25 })).toBe(
      "mostly condos and links"
    );
  });

  it("says a mix when no type or pair dominates", () => {
    expect(typeMix({ Detached: 30, "Condo Apartment": 25, "Att/Row/Townhouse": 25, Link: 20 })).toBe("a mix of types");
  });

  it("counts unknown sub-types in the total but never names them", () => {
    expect(typeMix({ Detached: 50, "Farm": 50 })).toBe("a mix of types");
  });

  it("returns null for no homes", () => {
    expect(typeMix(undefined)).toBeNull();
    expect(typeMix({})).toBeNull();
    expect(typeMix({ Detached: 0 })).toBeNull();
  });
});

describe("budgetMapHref", () => {
  it("opens the same market view as the other dashboard map links, capped at the price", () => {
    for (const region of ["7711 - Barrhaven - Half Moon Bay", "Vaughan", "Ottawa", "Nowhere Special"]) {
      expect(budgetMapHref(region, 1_300_400.6)).toBe(`${regionMapHref(region)}&maxPrice=1300401`);
    }
    expect(budgetMapHref("Nowhere Special", 900_000)).toBe("/properties?city=Nowhere%20Special&maxPrice=900000");
  });
});

describe("marketMaxPrice", () => {
  it("is the same in every market outside Toronto", () => {
    const barrhaven = marketMaxPrice(buyer, "Barrhaven - Half Moon Bay", RATE)!;
    expect(barrhaven).toBeGreaterThan(1_000_000);
    expect(marketMaxPrice(buyer, "Vaughan", RATE)).toBe(barrhaven);
  });

  it("differs in Toronto: higher when income sets the limit (lower tax rate), lower when savings do (land transfer tax)", () => {
    expect(marketMaxPrice(buyer, "Toronto C01", RATE)!).toBeGreaterThan(marketMaxPrice(buyer, "Vaughan", RATE)!);
    const cashLimited: Budget = { savings: 120_000, income: null, monthlyDebts: 0, firstTime: false };
    expect(marketMaxPrice(cashLimited, "Toronto C01", RATE)!).toBeLessThan(marketMaxPrice(cashLimited, "Vaughan", RATE)!);
  });

  it("is null when the savings cannot close any home", () => {
    expect(marketMaxPrice({ savings: 1_000, income: null, monthlyDebts: 0, firstTime: false }, "Vaughan", RATE)).toBeNull();
  });
});

describe("fetchBudgetMarket", () => {
  beforeEach(() => searchListings.mockReset());

  it("counts all homes for sale and those at or under the price, with the type mix", async () => {
    searchListings
      .mockResolvedValueOnce({ totalFound: 260, listings: [] })
      .mockResolvedValueOnce({
        totalFound: 212,
        listings: [],
        facetDistribution: { PropertySubType: { Detached: 150, "Att/Row/Townhouse": 62 } },
      });
    const r = await fetchBudgetMarket("Vaughan", 1_300_000);
    expect(r).toEqual({ region: "Vaughan", maxPrice: 1_300_000, total: 260, fits: 212, mix: "mostly detached" });

    const [allCall, fitCall] = searchListings.mock.calls.map((c) => c[0]);
    for (const call of [allCall, fitCall]) {
      expect(call.countOnly).toBe(true);
      expect(call.rawFilterBy).toContain("TransactionType:=`For Sale`");
      expect(call.rawFilterBy).toContain("PropertyType:!=Commercial");
    }
    expect(allCall.rawFilterBy).not.toContain("ListPrice");
    expect(fitCall.rawFilterBy).toContain("ListPrice:<=1300000");
    expect(fitCall.facetBy).toBe("PropertySubType");
  });

  it("has no mix when nothing fits", async () => {
    searchListings
      .mockResolvedValueOnce({ totalFound: 90, listings: [] })
      .mockResolvedValueOnce({ totalFound: 0, listings: [], facetDistribution: { PropertySubType: {} } });
    const r = await fetchBudgetMarket("Toronto C01", 400_000);
    expect(r.fits).toBe(0);
    expect(r.mix).toBeNull();
  });
});
