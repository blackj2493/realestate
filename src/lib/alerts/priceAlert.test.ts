import { describe, expect, it } from "vitest";
import { parsePriceAlert, priceAlertFilter, priceAlertSearchUrl } from "./priceAlert";
import { renderPriceAlertConfirmation, renderPriceAlertEmail } from "./priceAlertEmail";

describe("parsePriceAlert", () => {
  it("accepts a known city by name or slug and lowercases the email", () => {
    expect(parsePriceAlert({ email: " Ana@Example.COM ", city: "mississauga", maxPrice: 850000.4, source: "affordability" })).toEqual({
      email: "ana@example.com",
      city: "Mississauga",
      maxPrice: 850000,
      source: "affordability",
    });
    expect(parsePriceAlert({ email: "a@b.ca", city: "Richmond Hill", maxPrice: 1e6 })).toMatchObject({ city: "Richmond Hill", source: null });
  });

  it("refuses a bad email, an unknown city and a price outside the range", () => {
    expect(parsePriceAlert({ email: "nope", city: "Toronto", maxPrice: 700000 })).toEqual({ error: "Valid email is required" });
    expect(parsePriceAlert({ email: "a@b.ca", city: "Atlantis", maxPrice: 700000 })).toEqual({ error: "Unknown city" });
    expect(parsePriceAlert({ email: "a@b.ca", city: "Toronto", maxPrice: 1000 })).toEqual({ error: "Invalid price" });
    expect(parsePriceAlert({ email: "a@b.ca", city: "Toronto", maxPrice: "abc" })).toEqual({ error: "Invalid price" });
    expect(parsePriceAlert(null)).toEqual({ error: "Valid email is required" });
  });

  it("drops an unknown source instead of storing it", () => {
    expect(parsePriceAlert({ email: "a@b.ca", city: "Toronto", maxPrice: 700000, source: "<script>" })).toMatchObject({ source: null });
  });
});

describe("priceAlertFilter", () => {
  it("is homes for sale in the city, under the price, new since the watermark", () => {
    const f = priceAlertFilter("Mississauga", 850000, 1_700_000_000_000);
    expect(f).toContain("TransactionType:=`For Sale`");
    expect(f).toContain("PropertyType:!=Commercial");
    expect(f).toContain("ListPrice:<=850000");
    expect(f).toContain("EntryTimestamp:>1700000000000");
    expect(f).toContain("`Parking Space`");
    expect(f).toContain("`Vacant Land`");
    expect(f).toContain("City:=`Mississauga`");
  });

  it("expands Toronto to its feed districts (City:=Toronto matches almost nothing)", () => {
    const f = priceAlertFilter("Toronto", 700000, 0);
    expect(f).toContain("City:=[");
    expect(f).toContain("`Toronto C01`");
  });
});

describe("price alert emails", () => {
  const match = { listing_key: "W1234567", address: "1 Main St", city: "Mississauga", price: 799000, beds: 2, baths: 2, brokerage: "Acme Realty" };

  it("subject is the ticker line; every row shows the brokerage; the link keeps city and price", () => {
    const e = renderPriceAlertEmail({ city: "Mississauga", maxPrice: 850000, matches: [match], total: 9, unsubscribeUrl: "https://u" });
    expect(e.subject).toBe("9 new homes under $850,000 · Mississauga");
    expect(e.html).toContain("Acme Realty");
    expect(e.html).toContain("See all 9");
    expect(e.html).toContain("https://u");
    expect(e.text).toContain(priceAlertSearchUrl("https://www.pureproperty.ca", "Mississauga", 850000));
    expect(e.text).not.toMatch(/!/);
  });

  it("renders each home as a card with its photo, and a grey box when there is no photo", () => {
    const withPhoto = { ...match, thumb: "https://media.proptx.ca/w1234567.jpg" };
    const e = renderPriceAlertEmail({ city: "Mississauga", maxPrice: 850000, matches: [withPhoto, { ...match, listing_key: "W2" }], total: 2, unsubscribeUrl: "u" });
    expect(e.html).toContain('src="https://media.proptx.ca/w1234567.jpg"');
    expect(e.html.match(/<img /g)).toHaveLength(1);
    expect(e.html).toContain("$799,000");
    expect(e.html).toContain("2 bd · 2 ba");
  });

  it("never emits a non-http photo URL", () => {
    const e = renderPriceAlertEmail({ city: "Ajax", maxPrice: 700000, matches: [{ ...match, thumb: "javascript:alert(1)" }], total: 1, unsubscribeUrl: "u" });
    expect(e.html).not.toContain("<img");
    expect(e.html).not.toContain("javascript:");
  });

  it("singular subject, and a confirmation that says when the email comes", () => {
    expect(renderPriceAlertEmail({ city: "Ajax", maxPrice: 700000, matches: [match], total: 1, unsubscribeUrl: "u" }).subject).toBe(
      "1 new home under $700,000 · Ajax",
    );
    const c = renderPriceAlertConfirmation({ city: "Ajax", maxPrice: 700000, unsubscribeUrl: "https://u" });
    expect(c.subject).toBe("Alert on · new homes under $700,000 · Ajax");
    expect(c.text).toContain("none on the days they don't");
    expect(c.html).toContain("https://u");
  });
});
