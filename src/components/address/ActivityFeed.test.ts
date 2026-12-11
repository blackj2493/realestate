/**
 * ActivityFeed render tests (owner, 2026-12-11: "info not visible clearly" — every line was
 * truncated on a phone, the brokerage included). Static markup, as the component is a
 * Server Component.
 */
import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActiveEvent, NearbyListing } from "@/lib/address/nearbyForSale";
import type { SoldNearEvent } from "@/lib/address/soldNearPoint";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));
vi.mock("@/components/auth/SignInLink", () => ({
  default: ({ children, className }: { children?: React.ReactNode; className?: string }) =>
    React.createElement("a", { href: "/login", className }, children),
}));

const { default: ActivityFeed } = await import("./ActivityFeed");

const listing = (over: Partial<NearbyListing> = {}): NearbyListing =>
  ({
    id: "X1", address: "3108 Sample Boulevard", cityRegion: null, price: 588_888, beds: 3, bedsAbove: 3,
    bedsDen: 0, bedsDenKnown: true, baths: 3, subType: "Att/Row/Townhouse", imageUrl: "https://img.example/1.jpg",
    brokerage: "Sample Realty Inc., Brokerage", distanceM: 400, lat: null, lng: null, entryMs: Date.now() - 2 * 86_400_000,
    dom: 2, dropAmount: 0, ...over,
  }) as NearbyListing;

const sold: SoldNearEvent = {
  id: "S1", address: "12 Sample Court", closePrice: 700_000, soldDateMs: Date.UTC(2026, 10, 20), subType: "Semi-Detached",
  beds: 3, baths: 2, brokerage: "Other Realty Ltd., Brokerage", imageUrl: null, lat: null, lng: null,
};

const render = (active: ActiveEvent[], soldEvents: SoldNearEvent[], isConsumer = true) =>
  renderToStaticMarkup(
    React.createElement(ActivityFeed, { activeEvents: active, soldEvents, soldCount30: soldEvents.length || 2, isConsumer, radiusKm: 2 })
  );

describe("ActivityFeed rows", () => {
  it("shows the whole address, a short type, beds, baths, when and the brokerage, with nothing truncated", () => {
    const html = render([{ kind: "new", listing: listing() }], [sold]);
    expect(html).toContain("3108 Sample Boulevard");
    expect(html).toContain("Townhouse · 3 bd · 3 ba · ");
    expect(html).toContain(">listed 2d ago<");
    expect(html).toContain("Semi · 3 bd · 2 ba · ");
    expect(html).toContain(">sold Nov 20<");
    expect(html).toContain("Sample Realty Inc., Brokerage");
    expect(html).toContain("Other Realty Ltd., Brokerage");
    expect(html).not.toContain("truncate");
    expect(html).not.toContain("Att/Row");
  });

  it("puts the label on the photo and keeps the brokerage fallback", () => {
    const html = render([{ kind: "cut", listing: listing({ brokerage: null, dropAmount: 20_000 }) }], []);
    expect(html).toMatch(/<img[^>]*>.*CUT/);
    expect(html).toContain("now $588,888, was $608,888");
    expect(html).toContain("Brokerage unavailable");
  });

  it("keeps sold values out of the anonymous render", () => {
    const html = render([{ kind: "new", listing: listing() }], [], false);
    expect(html).toContain("price unlocks with a free account");
    expect(html).not.toContain("Other Realty");
  });
});
