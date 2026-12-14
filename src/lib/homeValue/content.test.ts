import { describe, expect, it } from "vitest";
import { HOME_VALUE_CITIES, homeValueCityBySlug, homeValueFaqs, homeValuePath, ontarioCityPrices } from "./content";
import type { CityFacts } from "@/lib/data/cityFacts";

const facts = {
  city: "Markham",
  facts: [
    { id: "price", text: "The median sale price of all home types in Markham was $1,050,000 in October 2026 (249 sales).", measure: { name: "", value: 0, unitText: "" } },
    { id: "under_first_ask", text: "In the last 12 months, 66% of homes in Markham sold for less than their first asking price (2,714 sales).", measure: { name: "", value: 0, unitText: "" } },
  ],
  faqs: [],
  updatedLabel: "November 8, 2026",
  updatedIso: "2026-11-08T08:00:00.000Z",
  summary: null,
} as CityFacts;

describe("home value content", () => {
  it("covers the 15 board cities and the 19 extra cities with hub-style slugs", () => {
    expect(HOME_VALUE_CITIES).toHaveLength(34);
    expect(homeValueCityBySlug("kawartha-lakes")).toBe("Kawartha Lakes");
    expect(homeValueCityBySlug("richmond-hill")).toBe("Richmond Hill");
    expect(homeValueCityBySlug("st-catharines")).toBe("St. Catharines");
    expect(homeValueCityBySlug("nowhere")).toBeNull();
    expect(homeValuePath("markham")).toBe("/home-value/markham");
    expect(homeValuePath()).toBe("/home-value");
  });

  it("answers the searched questions with the city facts and no valuation", () => {
    const faqs = homeValueFaqs("Markham", facts);
    const worth = faqs.find((f) => f.q === "How much is my house worth in Markham?")!;
    expect(worth.a).toContain("$1,050,000 in October 2026");
    expect(worth.a).toContain("A person checks every opinion");
    const now = faqs.find((f) => f.q === "Should I sell my house now or wait?")!;
    expect(now.a).toContain("does not forecast");
    expect(faqs.find((f) => f.q === "How accurate are online home value estimates?")!.a).toContain("about 8%");
  });

  it("still answers without facts (the Ontario page)", () => {
    const faqs = homeValueFaqs("Ontario", null);
    expect(faqs.every((f) => f.a.length > 20)).toBe(true);
  });
});

describe("ontarioCityPrices (the /home-value answer)", () => {
  const f = (month: string, price: number, days: number | null = 20): CityFacts => ({
    city: "x",
    facts: [
      { id: "price", text: "t", measure: { name: `Median sale price, all home types, ${month}`, value: price, unitText: "CAD" } },
      ...(days == null ? [] : [{ id: "days_to_sell" as const, text: "t", measure: { name: "Days", value: days, unitText: "days" } }]),
    ],
    faqs: [],
    updatedLabel: "December 12, 2026",
    updatedIso: "2026-12-12",
    summary: null,
  });

  it("states the range of city medians in one month, most expensive first", () => {
    const r = ontarioCityPrices([
      { city: "Toronto", slug: "toronto", facts: f("November 2026", 1_000_000) },
      { city: "Oshawa", slug: "oshawa", facts: f("November 2026", 700_000, null) },
      { city: "Oakville", slug: "oakville", facts: f("November 2026", 1_400_000) },
      { city: "Late", slug: "late", facts: f("October 2026", 2_000_000) },
      { city: "None", slug: "none", facts: null },
    ])!;
    expect(r.rows.map((x) => x.city)).toEqual(["Oakville", "Toronto", "Oshawa"]);
    expect(r.rows[2].daysToSell).toBeNull();
    expect(r.month).toBe("November 2026");
    expect(r.answer).toBe(
      "There is no single price for an Ontario home. In November 2026, the median sale price of all home types in Ontario's largest markets ranged from $700,000 in Oshawa to $1,400,000 in Oakville (3 cities). A home's own value depends on the homes most like it that sold nearby.",
    );
    expect(r.updatedIso).toBe("2026-12-12");
  });

  it("gives no answer with fewer than 3 cities in the same month", () => {
    expect(ontarioCityPrices([
      { city: "A", slug: "a", facts: f("November 2026", 1) },
      { city: "B", slug: "b", facts: f("November 2026", 2) },
      { city: "C", slug: "c", facts: f("October 2026", 3) },
    ])).toBeNull();
  });

  it("puts the range in the Ontario FAQ answer when there is no city price", () => {
    const a = homeValueFaqs("Ontario", null, "In November 2026, the range.")[0].a;
    expect(a).toContain("In November 2026, the range.");
  });
});
