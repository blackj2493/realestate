/**
 * PeerFactsSection render tests — asserted against emitted HTML (a Server Component's static
 * markup is what a visitor and a crawler receive). next/link and SignInLink are stubbed:
 * SignInLink reads usePathname(), which has no router in a bare render.
 */
import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PeerFactsRow, PeerGroup } from "@/lib/address/peerFacts";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));
vi.mock("@/components/auth/SignInLink", () => ({
  default: ({ children }: { children?: React.ReactNode }) => React.createElement("a", { href: "/login" }, children),
}));
// The section is pure render over its props; no read may happen in it.
vi.mock("@/lib/supabase/client", () => ({
  getServiceRoleClient: () => {
    throw new Error("PeerFactsSection must not query");
  },
}));

const { default: PeerFactsSection } = await import("./PeerFactsSection");

const row = (over: Partial<PeerFactsRow> = {}): PeerFactsRow => ({
  scope: "community",
  city: "Vaughan",
  area: "Patterson",
  sub_type: "Detached",
  beds: -1,
  window_end: "2026-12-01",
  sales: 40,
  median_price: 1_412_000,
  prev_sales: 36,
  prev_median_price: 1_380_000,
  ratio_n: 38,
  median_ratio: 0.985,
  over_ask_share: 0.21,
  dom_n: 39,
  median_dom: 18,
  tax_n: 37,
  median_tax: 7_240,
  prev_tax_n: 30,
  prev_median_tax: 6_980,
  fee_n: 0,
  median_fee: null,
  prev_fee_n: 0,
  prev_median_fee: null,
  computed_at: "2026-12-14T08:00:00Z",
  ...over,
});

const render = (props: Partial<React.ComponentProps<typeof PeerFactsSection>> = {}) =>
  renderToStaticMarkup(
    React.createElement(PeerFactsSection, {
      group: null,
      community: [row(), row({ sub_type: "Condo Apartment", sales: 9, median_price: 655_000, tax_n: 9, fee_n: 9, median_fee: 612 })],
      communityName: "Patterson",
      citySlug: "vaughan",
      canonical: "https://www.pureproperty.ca/address/on/vaughan/x-N1",
      isConsumer: false,
      ...props,
    })
  );

describe("anonymous render", () => {
  const html = render();

  it("leads with a dated, answer-first sentence", () => {
    expect(html).toContain("What homes sold for in Patterson");
    expect(html).toContain("Detached houses in Patterson sold for a median $1,412,000 in the 12 months to Nov 2026 (40 sales)");
  });

  it("does not name this home's type or bedrooms", () => {
    expect(html).not.toContain("Homes like this one nearby");
    expect(html).not.toMatch(/\d-bedroom/);
  });

  it("holds dollar figures to the public floors", () => {
    // 9 condo sales: the row shows (>= 5) but not its median price (< 15) or fee (< 25).
    expect(html).toContain("Condo Apartment");
    expect(html).not.toContain("$655,000");
    expect(html).not.toContain("$612");
  });

  it("links the matching /data pages and the sign-up", () => {
    expect(html).toContain('href="/data/sold-prices/vaughan"');
    expect(html).toContain('href="/login"');
  });

  it("emits a Dataset with the public figures only", () => {
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]);
    expect(ld["@type"]).toBe("Dataset");
    expect(JSON.stringify(ld)).not.toContain("655000");
  });

  it("hides a group of 4 and shows a group of 5", () => {
    const four = render({ community: [row({ sales: 4 })] });
    expect(four).toBe("");
    const five = render({ community: [row({ sales: 5, ratio_n: 5, dom_n: 5 })] });
    expect(five).toContain("Detached");
    expect(five).toContain("5 detached houses in Patterson sold in the 12 months to Nov 2026");
  });

  it("renders nothing when the query failed (no rows)", () => {
    expect(render({ community: [] })).toBe("");
  });
});

describe("consumer render", () => {
  const group: PeerGroup = { level: "community_type", row: row() };

  it("names the group, says why it fell back, and dates the figures", () => {
    const html = render({ group, isConsumer: true });
    expect(html).toContain("Homes like this one nearby");
    expect(html).toContain("Group: detached houses in Patterson.");
    expect(html).toContain("Fewer than 5 homes with the same bedroom count sold here");
    expect(html).toContain("12 months to Nov 2026");
    expect(html).not.toContain('href="/login"');
    // Consumer figures are not published as structured data.
    expect(html).not.toContain("application/ld+json");
  });

  it("falls back to the community table when the group has no figures", () => {
    const html = render({ group: { level: "community_type_beds", row: row({ sales: 4 }) }, isConsumer: true });
    expect(html).toContain("What homes sold for in Patterson");
    expect(html).not.toContain('href="/login"');
  });
});

describe("no per-listing values", () => {
  it("renders only group aggregates, even when a row carries stray fields", () => {
    const leaky = { ...row(), listing_key: "N9999999", unparsed_address: "99 Secret Crescent", close_price: 1_234_567 } as PeerFactsRow;
    for (const html of [render({ community: [leaky] }), render({ group: { level: "community_type", row: leaky }, isConsumer: true })]) {
      expect(html).not.toContain("N9999999");
      expect(html).not.toContain("Secret Crescent");
      expect(html).not.toContain("1,234,567");
      expect(html).not.toContain("1234567");
    }
  });
});
