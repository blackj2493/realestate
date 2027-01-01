import { describe, expect, it } from "vitest";
import { openHouseDays, parseOpenHouseAlert, rowsBySlug, soonestKeys, thursdayWindow, type OpenHouseHome, type OpenHouseRow } from "./openHouseAlert";
import { renderOpenHouseAlertConfirmation, renderOpenHouseAlertEmail } from "./openHouseAlertEmail";

const row = (key: string, date: string, start: string | null, city = "Mississauga"): OpenHouseRow => ({
  listing_key: key,
  city,
  open_date: date,
  start_at: start,
  end_at: null,
  open_format: "In Person",
  url: null,
});
const home = (key: string): OpenHouseHome => ({ listing_key: key, address: `${key} Main St`, price: 650000, beds: 3, baths: 2, brokerage: "Acme Realty" });

describe("parseOpenHouseAlert", () => {
  it("accepts a study city by slug or name and lowercases the email", () => {
    expect(parseOpenHouseAlert({ email: " Ana@Gmail.com ", city: "richmond-hill", source: "open_houses" })).toEqual({
      email: "ana@gmail.com",
      slug: "richmond-hill",
      city: "Richmond Hill",
      source: "open_houses",
    });
    expect(parseOpenHouseAlert({ email: "a@b.ca", city: "Toronto" })).toMatchObject({ slug: "toronto", source: null });
  });
  it("refuses a bad email and an unknown city", () => {
    expect(parseOpenHouseAlert({ email: "x", city: "toronto" })).toEqual({ error: "Valid email is required" });
    expect(parseOpenHouseAlert({ email: "a@b.ca", city: "nowhere" })).toEqual({ error: "Unknown city" });
  });
});

describe("thursdayWindow", () => {
  it("is Thursday to Sunday on a Toronto Thursday", () => {
    // 2026-12-03 is a Thursday; 06:00 UTC is 01:00 in Toronto.
    expect(thursdayWindow(new Date("2026-12-03T06:00:00Z"))).toEqual({ today: "2026-12-03", from: "2026-12-03", to: "2026-12-06" });
  });
  it("uses the Toronto date, not UTC", () => {
    // 03:00 UTC Thursday is still Wednesday evening in Toronto.
    expect(thursdayWindow(new Date("2026-12-03T03:00:00Z"))).toBeNull();
    expect(thursdayWindow(new Date("2026-12-04T03:00:00Z"))).toEqual({ today: "2026-12-03", from: "2026-12-03", to: "2026-12-06" });
  });
  it("is null on other days", () => {
    expect(thursdayWindow(new Date("2026-12-05T15:00:00Z"))).toBeNull();
  });
});

describe("grouping", () => {
  it("rowsBySlug puts the Toronto districts under toronto", () => {
    const m = rowsBySlug([row("A", "2026-12-05", null, "Toronto C08"), row("B", "2026-12-05", null, "Toronto E01"), row("C", "2026-12-05", null, null as unknown as string)]);
    expect(m.get("toronto")?.map((r) => r.listing_key)).toEqual(["A", "B"]);
    expect(m.size).toBe(1);
  });

  it("openHouseDays: soonest first, sold homes dropped, a home listed under each of its days", () => {
    const rows = [
      row("B", "2026-12-06", "2026-12-06T19:00:00Z"),
      row("A", "2026-12-05", "2026-12-05T18:00:00Z"),
      row("A", "2026-12-06", "2026-12-06T18:00:00Z"),
      row("SOLD", "2026-12-05", "2026-12-05T17:00:00Z"),
    ];
    const homes = new Map([["A", home("A")], ["B", home("B")]]);
    const r = openHouseDays(rows, homes);
    expect(r.total).toBe(3); // the page's count: every home with an open house
    expect(r.shown).toBe(2);
    expect(r.days.map((d) => [d.date, d.items.map((i) => i.home.listing_key)])).toEqual([
      ["2026-12-05", ["A"]],
      ["2026-12-06", ["A", "B"]],
    ]);
  });

  it("openHouseDays and soonestKeys respect their limits", () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`K${i}`, "2026-12-05", `2026-12-05T${String(10 + (i % 10)).padStart(2, "0")}:${String(i).padStart(2, "0")}:00Z`));
    const homes = new Map(rows.map((r) => [r.listing_key, home(r.listing_key)]));
    expect(openHouseDays(rows, homes, 5).shown).toBe(5);
    expect(soonestKeys(rows, 7)).toHaveLength(7);
    expect(soonestKeys(rows, 7)[0]).toBe("K0");
  });
});

describe("open house emails", () => {
  const days = [{ date: "2026-12-05", items: [{ home: home("W1234567"), slot: { date: "2026-12-05", startAt: "2026-12-05T19:00:00Z", endAt: "2026-12-05T21:00:00Z", virtual: false, url: null } }] }];

  it("ticker subject, times in Toronto, the brokerage, the city page link", () => {
    const e = renderOpenHouseAlertEmail({ city: "Mississauga", slug: "mississauga", days, total: 23, shown: 1, unsubscribeUrl: "https://u" });
    expect(e.subject).toBe("23 open houses · Mississauga · Thu to Sun");
    expect(e.html).toContain("Saturday, December 5");
    expect(e.html).toContain("2:00 p.m. to 4:00 p.m.");
    expect(e.html).toContain("Acme Realty");
    expect(e.html).toContain("/open-houses/mississauga");
    expect(e.html).toContain("See all 23");
    expect(e.text).toContain("https://u");
    expect(e.text).not.toMatch(/!/);
  });

  it("shows each home as a photo card, and a grey box when there is no photo", () => {
    const slot = days[0].items[0].slot;
    const two = [{ date: "2026-12-05", items: [
      { home: { ...home("W1"), thumb: "https://media.proptx.ca/w1.jpg" }, slot },
      { home: home("W2"), slot },
    ] }];
    const e = renderOpenHouseAlertEmail({ city: "Mississauga", slug: "mississauga", days: two, total: 2, shown: 2, unsubscribeUrl: "https://u" });
    expect(e.html).toContain('src="https://media.proptx.ca/w1.jpg"');
    expect(e.html.match(/<img /g)).toHaveLength(1);
    expect(e.html).toContain("$650,000");
    expect(e.html).toContain("3 bd · 2 ba");
  });

  it("confirmation says when it comes", () => {
    const c = renderOpenHouseAlertConfirmation({ city: "Ajax", slug: "ajax", unsubscribeUrl: "https://u" });
    expect(c.subject).toBe("Alert on · Ajax open houses · every Thursday");
    expect(c.text).toContain("Every Thursday morning");
    expect(c.html).toContain("/open-houses/ajax");
  });
});
