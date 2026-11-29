import { describe, expect, it } from "vitest";
import { buildTaxFacts, estimateTax, getTaxData, rankedTaxCities, taxAreaBySlug, taxHomeTypeOf, type PropertyTaxFile, type TaxArea, type TaxStats } from "./propertyTax";

const s = (medianTax: number, taxPer100k: number, sales = 100): TaxStats => ({ sales, medianTax, lowTax: medianTax - 1000, highTax: medianTax + 1000, medianPrice: 900000, taxPer100k });
const area = (city: string, slug: string, tax: number, per100k: number): TaxArea => ({
  city,
  slug,
  taxYear: 2025,
  all: s(tax, per100k),
  byType: { detached: s(tax + 1500, per100k), semi: null, town: null, condoTown: null, condoApt: s(tax - 1500, per100k) },
  communities: [],
});
const file: PropertyTaxFile = {
  generatedAt: "2026-11-26T11:00:00.000Z",
  from: "2025-11-01",
  to: "2026-11-01",
  cities: [area("Toronto", "toronto", 4170, 501), area("Brampton", "brampton", 5790, 702), area("London", "london", 4060, 737), area("Vaughan", "vaughan", 5090, 469), area("Belleville", "belleville", 4100, 852)],
};

describe("propertyTax", () => {
  it("maps MLS® sub types, including TRREB's trailing space", () => {
    expect(taxHomeTypeOf("Semi-Detached ")).toBe("semi");
    expect(taxHomeTypeOf("Condo Apartment")).toBe("condoApt");
    expect(taxHomeTypeOf("Vacant Land")).toBeNull();
  });

  it("ranks cities by tax per $100,000, lowest first", () => {
    expect(rankedTaxCities(file).map((c) => c.slug)).toEqual(["vaughan", "toronto", "brampton", "london", "belleville"]);
  });

  it("answers the searched questions with the yearly and monthly bill", () => {
    const f = buildTaxFacts(file.cities[0], file, 2026)!;
    expect(f.title).toBe("How Much Is Property Tax in Toronto? (2026) By Home Type and Community");
    expect(f.facts[0].text).toBe(
      "Homes that sold in Toronto from Nov 2025 to Oct 2026 carried a median property tax of $4,170 a year (about $348 a month); the middle half paid $3,170 to $5,170.",
    );
    expect(f.facts.find((x) => x.id === "rate")!.text).toContain("the 2nd lowest of 5 Ontario cities (from $469 in Vaughan to $852 in Belleville)");
    expect(f.faqs.map((q) => q.q)).toContain("How much is property tax in Toronto per month?");
    expect(f.faqs[1].a).toContain("detached house $473, condo apartment $223 a month");
  });

  it("ships a data file whose cities all build", () => {
    const data = getTaxData();
    expect(data.cities.length).toBeGreaterThanOrEqual(10);
    expect(taxAreaBySlug("toronto")).not.toBeNull();
    for (const c of data.cities) expect(buildTaxFacts(c, data, 2026)).not.toBeNull();
  });
});

describe("estimateTax", () => {
  const area = {
    city: "Testville",
    slug: "testville",
    taxYear: 2025,
    all: { sales: 1000, medianTax: 4000, lowTax: 3000, highTax: 5000, medianPrice: 800000, taxPer100k: 500 },
    byType: {
      detached: { sales: 400, medianTax: 6000, lowTax: 5000, highTax: 7000, medianPrice: 1200000, taxPer100k: 480 },
      semi: null,
      town: null,
      condoTown: null,
      condoApt: { sales: 300, medianTax: 2800, lowTax: 2400, highTax: 3200, medianPrice: 520000, taxPer100k: 540 },
    },
    communities: [{ name: "Old Town", sales: 60, medianTax: 5000, lowTax: 4000, highTax: 6000, medianPrice: 900000, taxPer100k: 610 }],
  } as TaxArea;

  it("uses all homes by default, rounded to $10", () => {
    expect(estimateTax(area, 800000)).toEqual({ annual: 4000, monthly: 333, per100k: 500, basis: { label: "homes sold in Testville", sales: 1000 } });
    expect(estimateTax(area, 812345)!.annual).toBe(4060);
  });

  it("uses the home type, and a community over the type", () => {
    expect(estimateTax(area, 1000000, { type: "condoApt" })).toMatchObject({ annual: 5400, basis: { label: "condo apartments sold in Testville" } });
    expect(estimateTax(area, 1000000, { type: "detached", community: "Old Town" })).toMatchObject({ annual: 6100, basis: { label: "homes sold in Old Town" } });
  });

  it("falls back to all homes for a type without a figure, and is null for no price", () => {
    expect(estimateTax(area, 1000000, { type: "semi" })!.per100k).toBe(500);
    expect(estimateTax(area, 0)).toBeNull();
    expect(estimateTax(area, NaN)).toBeNull();
  });
});
