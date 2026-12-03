import { describe, expect, it } from "vitest";
import { buildKeyFacts, parkingFact, parkingSplitShort } from "./keyFacts";

const house = {
  ListingKey: "W14113724",
  PropertySubType: "Att/Row/Townhouse",
  ArchitecturalStyle: ["2-Storey"],
  LivingAreaRange: "1500-2000",
  LotWidth: 24.93,
  LotDepth: 75.46,
  LotSizeUnits: "Feet",
  ApproximateAge: "0-5",
  ParkingTotal: 3,
  CoveredSpaces: 2,
  ParkingSpaces: 1,
  GarageType: "Detached",
  Basement: ["Partially Finished"],
  HeatType: "Forced Air",
  Cooling: ["Central Air"],
  TaxAnnualAmount: 5120.4,
  TaxYear: 2026,
};

describe("parkingFact", () => {
  it("splits garage and driveway when they add up to the total", () => {
    expect(parkingFact(house)).toEqual({ label: "Parking", value: "3 total", sub: "2 garage (Detached) + 1 driveway" });
    expect(parkingSplitShort(house)).toBe("2 + 1");
  });

  it("shows only the garage count when the parts do not add up", () => {
    const p = { ParkingTotal: 4, CoveredSpaces: 1, ParkingSpaces: 2 };
    expect(parkingFact(p)).toEqual({ label: "Parking", value: "4 total", sub: "1 garage" });
    expect(parkingSplitShort(p)).toBeNull();
  });

  it("shows the total alone when there is no garage", () => {
    expect(parkingFact({ ParkingTotal: 2, CoveredSpaces: 0, ParkingSpaces: 2 })).toEqual({ label: "Parking", value: "2 total" });
  });

  it("returns null when the feed has no parking", () => {
    expect(parkingFact({})).toBeNull();
  });
});

describe("buildKeyFacts", () => {
  it("builds the rows in reading order and skips missing facts", () => {
    const rows = buildKeyFacts(house, { active: { daysOnMarket: 12, listedIso: "2026-10-24T14:00:00Z" } });
    expect(rows.map((r) => r.label)).toEqual([
      "Type", "Style", "Size", "Lot", "Age", "Parking", "Basement", "Heating", "Cooling", "Taxes", "Listed", "Days on market", "MLS®",
    ]);
    expect(rows.find((r) => r.label === "Size")?.value).toBe("1500–2000 sq ft");
    expect(rows.find((r) => r.label === "Lot")?.value).toBe("24.93 × 75.46 ft");
    expect(rows.find((r) => r.label === "Age")?.value).toBe("0–5 years");
    expect(rows.find((r) => r.label === "Taxes")?.value).toBe("$5,120 / yr (2026)");
    expect(rows.find((r) => r.label === "Listed")?.value).toBe("Oct 24, 2026");
  });

  it("leaves out days on market and the listed date when not active", () => {
    const labels = buildKeyFacts(house).map((r) => r.label);
    expect(labels).not.toContain("Days on market");
    expect(labels).not.toContain("Listed");
  });

  it("drops taxes and fees on a lease, and a TMI figure always", () => {
    const condo = { ...house, AssociationFee: 604.5 };
    expect(buildKeyFacts(condo).find((r) => r.label === "Maintenance fee")?.value).toBe("$605 / month");
    const lease = buildKeyFacts(condo, { isLease: true }).map((r) => r.label);
    expect(lease).not.toContain("Taxes");
    expect(lease).not.toContain("Maintenance fee");
    expect(buildKeyFacts({ ...house, TaxType: "TMI" }).map((r) => r.label)).not.toContain("Taxes");
  });

  it("uses BuildingAreaTotal in square feet over the range band", () => {
    expect(buildKeyFacts({ BuildingAreaTotal: 1655, BuildingAreaUnits: "Square Feet", LivingAreaRange: "1500-2000" })[0])
      .toEqual({ label: "Size", value: "1,655 sq ft" });
  });
});
