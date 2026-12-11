import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/address/resolveProfile", () => ({ geocodeCached: vi.fn() }));
vi.mock("@/lib/address/soldNearPoint", () => ({ getSoldAreaVotes: vi.fn(), getSoldNearGated: vi.fn() }));
vi.mock("@/lib/address/nearbyForSale", () => ({ getNearbyForSale: vi.fn() }));
vi.mock("./cardFactsServer", () => ({ cachedRange: vi.fn() }));
vi.mock("./marketTemperatureServer", () => ({ cachedTemperature: vi.fn() }));

import { geocodeCached } from "@/lib/address/resolveProfile";
import { getSoldAreaVotes, getSoldNearGated } from "@/lib/address/soldNearPoint";
import { getNearbyForSale } from "@/lib/address/nearbyForSale";
import { cachedRange } from "./cardFactsServer";
import { cachedTemperature } from "./marketTemperatureServer";
import { buildHomeFacts, resolveHome } from "./myHomeServer";
import type { OwnerHome } from "./myHome";

const GEO = { label: "34 circus crescent", lat: 43.71, lng: -79.83, postal: "L7A4V6", city: "Brampton", cityRegion: "Fletcher's Meadow" };
const HOME: OwnerHome = { address: "34 Circus Crescent", unit: null, city: "Brampton", cityRegion: "Northwest Brampton", postal: "L7A4V6", lat: 43.71, lng: -79.83, subType: "Townhouse", beds: 3 };

beforeEach(() => vi.clearAllMocks());

describe("resolveHome", () => {
  it("takes the community from sold homes on the street, not the geocoder's neighbourhood", async () => {
    vi.mocked(geocodeCached).mockResolvedValue(GEO);
    vi.mocked(getSoldAreaVotes).mockImplementation(async (_a, _b, _r, _l, q) => (q ? Array(5).fill("Northwest Brampton") : []));
    const h = await resolveHome({ address: "34 Circus Cres, Brampton", subType: "Townhouse", beds: 3 });
    expect(h).toMatchObject({ address: "34 Circus Crescent", city: "Brampton", cityRegion: "Northwest Brampton", postal: "L7A4V6", unit: null });
    expect(vi.mocked(geocodeCached).mock.calls[0][0]).toBe("34 Circus Cres, Brampton, Ontario");
  });

  it("keeps the unit, which the geocoder drops, and geocodes the building", async () => {
    vi.mocked(geocodeCached).mockResolvedValue({ ...GEO, label: "2945 thomas street", city: "Mississauga" });
    vi.mocked(getSoldAreaVotes).mockResolvedValue([]);
    const h = await resolveHome({ address: "86-2945 Thomas St, Mississauga", subType: "Condo Apartment", beds: null });
    expect(h?.unit).toBe("86");
    expect(h?.cityRegion).toBeNull();
    expect(vi.mocked(geocodeCached).mock.calls[0][0]).toBe("2945 Thomas St, Mississauga, Ontario");
  });

  it("returns null with no geocode, no city, or a point outside Ontario", async () => {
    vi.mocked(getSoldAreaVotes).mockResolvedValue([]);
    vi.mocked(geocodeCached).mockResolvedValue(null);
    expect(await resolveHome({ address: "1 Nowhere Rd", subType: "Detached", beds: null })).toBeNull();
    vi.mocked(geocodeCached).mockResolvedValue({ ...GEO, city: null });
    expect(await resolveHome({ address: "1 Nowhere Rd", subType: "Detached", beds: null })).toBeNull();
    vi.mocked(geocodeCached).mockResolvedValue({ ...GEO, lat: 49.28, lng: -123.12 });
    expect(await resolveHome({ address: "1 Nowhere Rd", subType: "Detached", beds: null })).toBeNull();
  });

  it("drops a malformed postal code rather than store it", async () => {
    vi.mocked(geocodeCached).mockResolvedValue({ ...GEO, postal: "L7A" });
    vi.mocked(getSoldAreaVotes).mockResolvedValue([]);
    expect((await resolveHome({ address: "34 Circus Cres", subType: "Townhouse", beds: 3 }))?.postal).toBeNull();
  });
});

describe("buildHomeFacts", () => {
  const range = { rung: "community" as const, n: 22, p10: 700_000, p25: 735_000, p50: 760_000, p75: 790_000, p90: 820_000 };

  beforeEach(() => {
    vi.mocked(getNearbyForSale).mockResolvedValue({
      totalFound: 41,
      radiusKm: 2,
      typeMix: [
        { label: "Detached", count: 20, medianAsking: 1_100_000, medianDaysListed: 30 },
        { label: "Att/Row/Townhouse", count: 9, medianAsking: 820_000, medianDaysListed: 21 },
      ],
    } as never);
    vi.mocked(cachedRange).mockResolvedValue(range);
    vi.mocked(getSoldNearGated).mockResolvedValue({
      events: [{ id: "a", address: "23 Circus Cres", closePrice: 777_000, soldDateMs: 1, subType: "Att/Row/Townhouse", beds: 3, baths: 3, brokerage: "X Realty", imageUrl: null, lat: null, lng: null }],
      count30: 1, count90: 1, medianClose90: 777_000, closeToAskPct90: 99,
    });
    vi.mocked(cachedTemperature).mockResolvedValue({ points: [{ month: "2026-11-01", snlr: 50, sales: 100, newListings: 200 }], current: null, verdict: "balanced", trend: null, previousVerdict: null });
  });

  it("gathers every fact for a consumer", async () => {
    const f = await buildHomeFacts(HOME, { withVow: true, nowMs: Date.parse("2026-12-10T12:00:00Z") });
    expect(f.range).toEqual(range);
    expect(f.sales.map((s) => s.id)).toEqual(["a"]);
    expect(f.forSale).toEqual({ total: 41, radiusKm: 2 });
    expect(f.temperature?.verdict).toBe("balanced");
    expect(vi.mocked(cachedTemperature).mock.calls[0][0]).toBe("Brampton");
    expect(f.competition).toEqual({ count: 9, medianAsking: 820_000, medianDaysListed: 21, nearest100: false, homes: [] });
    expect(f.temperatureArea).toBe("Brampton");
    expect(f.priceChange).toMatchObject({ city: "Brampton", slug: "brampton", what: "semi-detached homes and townhouses" });
  });

  it("reads no VOW data for a non-consumer", async () => {
    const f = await buildHomeFacts(HOME, { withVow: false });
    expect(f).toMatchObject({ range: null, sales: [], forSale: { total: 41, radiusKm: 2 }, temperature: null });
    // Both are public (IDX actives, a published aggregate), so a non-consumer gets them too.
    expect(f.competition?.count).toBe(9);
    expect(f.priceChange?.city).toBe("Brampton");
    expect(cachedRange).not.toHaveBeenCalled();
    expect(getSoldNearGated).not.toHaveBeenCalled();
    expect(cachedTemperature).not.toHaveBeenCalled();
  });

  it("flags each failure on its own, never as an empty answer", async () => {
    vi.mocked(cachedRange).mockRejectedValue(new Error("rpc down"));
    vi.mocked(getSoldNearGated).mockResolvedValue(null);
    vi.mocked(getNearbyForSale).mockRejectedValue(new Error("ts down"));
    vi.mocked(cachedTemperature).mockRejectedValue(new Error("x"));
    const f = await buildHomeFacts(HOME, { withVow: true });
    expect(f).toMatchObject({ range: null, rangeFailed: true, sales: [], salesFailed: true, forSale: null, competition: null, temperature: null });
  });

  it("reads the market from the home's area when the geocoder's city has none", async () => {
    vi.mocked(cachedTemperature).mockImplementation(async (region) =>
      region === "Nepean"
        ? { points: [{ month: "2026-11-01", snlr: 40, sales: 3, newListings: 8 }], current: null, verdict: null, trend: null, previousVerdict: null }
        : { points: [{ month: "2026-11-01", snlr: 50, sales: 100, newListings: 200 }], current: null, verdict: "sellers", trend: null, previousVerdict: null }
    );
    const ottawa = { ...HOME, city: "Nepean", cityRegion: "7711 - Barrhaven - Half Moon Bay", subType: "Detached" as const };
    const f = await buildHomeFacts(ottawa, { withVow: true });
    expect(f.temperature?.verdict).toBe("sellers");
    expect(f.temperatureArea).toBe("7711 - Barrhaven - Half Moon Bay");
    // Price change: the published table has Ottawa, not Nepean.
    expect(f.priceChange).toMatchObject({ city: "Ottawa", what: "detached homes" });
  });

  it("skips the range without an area key", async () => {
    const f = await buildHomeFacts({ ...HOME, cityRegion: null, postal: null }, { withVow: true });
    expect(f.range).toBeNull();
    expect(f.rangeFailed).toBeUndefined();
    expect(cachedRange).not.toHaveBeenCalled();
  });
});
