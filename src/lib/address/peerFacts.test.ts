import { describe, it, expect, vi, beforeEach } from "vitest";

// Supabase stub: each test sets what `from(table)` resolves to, and records the tables read.
const reads: string[] = [];
let respond: (table: string) => { data: unknown; error: unknown } = () => ({ data: [], error: null });
let throwOnClient = false;

function builder(table: string) {
  const result = () => Promise.resolve(respond(table));
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "limit", "abortSignal"]) b[m] = () => b;
  b.maybeSingle = result;
  b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => result().then(ok, bad);
  return b;
}

vi.mock("@/lib/supabase/client", () => ({
  getServiceRoleClient: () => {
    if (throwOnClient) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
    return {
      from: (t: string) => {
        reads.push(t);
        return builder(t);
      },
    };
  },
}));

const m = await import("./peerFacts");
const {
  MIN_PEER_N,
  PUBLIC_PRICE_MIN_N,
  PUBLIC_COST_MIN_N,
  windowLabel,
  pickPeerGroup,
  peerFigures,
  peerSummary,
  publicCommunityRows,
  groupLabel,
  fsaOf,
  loadPeerFacts,
  getCommunityPeerRows,
  _clearPeerFactsMemo,
} = m;
type Row = import("./peerFacts").PeerFactsRow;

const row = (over: Partial<Row> = {}): Row => ({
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

const key = { city: "Vaughan", cityRegion: "Patterson", fsa: "L4J", subType: "Detached", beds: 3 };

beforeEach(() => {
  reads.length = 0;
  throwOnClient = false;
  respond = () => ({ data: [], error: null });
  _clearPeerFactsMemo();
});

describe("windowLabel", () => {
  it("names the last full month before the exclusive end", () => {
    expect(windowLabel("2026-12-01")).toBe("12 months to Nov 2026");
    expect(windowLabel("2026-12-01", 1)).toBe("12 months to Nov 2025");
  });
  it("wraps January to December of the year before", () => {
    expect(windowLabel("2027-01-01")).toBe("12 months to Dec 2026");
  });
  it("returns null for a missing date", () => {
    expect(windowLabel("")).toBeNull();
  });
});

describe("pickPeerGroup — fallback order", () => {
  const beds3 = row({ beds: 3, sales: 12 });
  const allBeds = row({ beds: -1, sales: 40 });
  const fsa = row({ scope: "fsa", city: "", area: "L4J", beds: -1, sales: 90 });

  it("uses community + type + beds first", () => {
    expect(pickPeerGroup(key, [allBeds, beds3], fsa)).toEqual({ level: "community_type_beds", row: beds3 });
  });
  it("falls back to community + type when the bedroom group is under 5", () => {
    const g = pickPeerGroup(key, [allBeds, row({ beds: 3, sales: 4 })], fsa);
    expect(g?.level).toBe("community_type");
  });
  it("falls back to community + type when the bedroom group has no row, or no beds are known", () => {
    expect(pickPeerGroup(key, [allBeds], fsa)?.level).toBe("community_type");
    expect(pickPeerGroup({ ...key, beds: null }, [allBeds, beds3], fsa)?.level).toBe("community_type");
  });
  it("falls back to the FSA when the community type group is under 5", () => {
    const g = pickPeerGroup(key, [row({ beds: -1, sales: 4 })], fsa);
    expect(g).toEqual({ level: "fsa_type", row: fsa });
  });
  it("returns null when every level is under 5", () => {
    expect(pickPeerGroup(key, [row({ beds: 3, sales: 4 }), row({ sales: 4 })], row({ scope: "fsa", sales: 4 }))).toBeNull();
  });
  it("never matches another property type", () => {
    expect(pickPeerGroup(key, [row({ sub_type: "Condo Apartment" })], null)).toBeNull();
  });
  it("treats 5 and more bedrooms as one group", () => {
    const g = pickPeerGroup({ ...key, beds: 7 }, [row({ beds: 5, sales: 9 })], null);
    expect(g?.level).toBe("community_type_beds");
  });
});

describe("group-size floor", () => {
  it("hides a group of 4 and every figure from it", () => {
    expect(peerFigures(row({ sales: 4, ratio_n: 4, dom_n: 4, tax_n: 4 }), "consumer")).toEqual([]);
    expect(peerFigures(row({ sales: 4 }), "public")).toEqual([]);
    expect(peerSummary("detached houses in Patterson", row({ sales: 4 }), "consumer")).toBeNull();
  });
  it("shows a group of 5", () => {
    const figs = peerFigures(row({ sales: 5, ratio_n: 5, dom_n: 5, tax_n: 5, prev_sales: 5, prev_tax_n: 5 }), "consumer");
    expect(figs.map((f) => f.id)).toEqual(["price", "ratio", "over_ask", "dom", "tax"]);
    expect(MIN_PEER_N).toBe(5);
  });
  it("drops one figure whose own sample is under 5, keeps the rest", () => {
    const figs = peerFigures(row({ sales: 8, ratio_n: 4, dom_n: 8 }), "consumer");
    expect(figs.map((f) => f.id)).not.toContain("ratio");
    expect(figs.map((f) => f.id)).not.toContain("over_ask");
    expect(figs.map((f) => f.id)).toContain("dom");
  });
  it("leaves the change out when the prior window is under the floor", () => {
    const price = peerFigures(row({ sales: 8, prev_sales: 4 }), "consumer").find((f) => f.id === "price");
    expect(price?.sub).toBe("8 sales, 12 months to Nov 2026");
  });
  it("public tier: a median price needs 15 sales, else the count shows", () => {
    expect(PUBLIC_PRICE_MIN_N).toBe(15);
    const thin = peerFigures(row({ sales: 14 }), "public");
    expect(thin.map((f) => f.id)).not.toContain("price");
    expect(thin[0]).toMatchObject({ id: "sales", value: "14" });
    expect(peerFigures(row({ sales: 15 }), "public")[0].id).toBe("price");
  });
  it("public tier: tax and fee need 25", () => {
    expect(PUBLIC_COST_MIN_N).toBe(25);
    expect(peerFigures(row({ tax_n: 24 }), "public").map((f) => f.id)).not.toContain("tax");
    expect(peerFigures(row({ tax_n: 25 }), "public").map((f) => f.id)).toContain("tax");
    expect(peerFigures(row({ fee_n: 24, median_fee: 640 }), "public").map((f) => f.id)).not.toContain("fee");
    expect(peerFigures(row({ fee_n: 9, median_fee: 640 }), "consumer").map((f) => f.id)).toContain("fee");
  });
});

describe("figures and labels", () => {
  it("dates every figure", () => {
    for (const f of peerFigures(row(), "consumer")) expect(f.sub).toContain("12 months to Nov 2026");
  });
  it("states the change against the prior 12 months", () => {
    const p = peerFigures(row(), "consumer").find((f) => f.id === "price");
    expect(p?.value).toBe("$1,412,000");
    expect(p?.sub).toBe("40 sales, 12 months to Nov 2026; up 2.3% on the 12 months to Nov 2025");
    const t = peerFigures(row(), "consumer").find((f) => f.id === "tax");
    expect(t?.sub).toContain("up 3.7% on the 12 months to Nov 2025");
  });
  it("leads the summary with the number", () => {
    expect(peerSummary("3-bedroom detached houses in Patterson", row(), "consumer")).toBe(
      "3-bedroom detached houses in Patterson sold for a median $1,412,000 in the 12 months to Nov 2026 (40 sales), up 2.3% on the year before."
    );
    expect(peerSummary("detached houses in Patterson", row({ sales: 9 }), "public")).toBe(
      "9 detached houses in Patterson sold in the 12 months to Nov 2026, a median 18 days after listing."
    );
  });
  it("names the group", () => {
    expect(groupLabel("community_type_beds", row({ beds: 3 }))).toBe("3-bedroom detached houses in Patterson");
    expect(groupLabel("community_type_beds", row({ beds: 5, sub_type: "Condo Apartment" }))).toBe("5+ bedroom condo apartments in Patterson");
    expect(groupLabel("community_type", row({ sub_type: "Att/Row/Townhouse" }))).toBe("freehold townhouses in Patterson");
    expect(groupLabel("fsa_type", row({ area: "L4J" }))).toBe("detached houses in postal area L4J");
  });
  it("public table: all-bedroom rows of 5+, largest first, capped", () => {
    const rows = publicCommunityRows([
      row({ sub_type: "Condo Apartment", sales: 20 }),
      row({ sub_type: "Detached", sales: 40 }),
      row({ sub_type: "Link", sales: 4 }),
      row({ sub_type: "Detached", beds: 3, sales: 30 }),
      ...Array.from({ length: 10 }, (_, i) => row({ sub_type: `T${i}`, sales: 6 })),
    ]);
    expect(rows[0].sub_type).toBe("Detached");
    expect(rows[1].sub_type).toBe("Condo Apartment");
    expect(rows.every((r) => r.beds === -1 && r.sales >= 5)).toBe(true);
    expect(rows).toHaveLength(8);
  });
  it("reads the FSA from the address, else the postal column", () => {
    expect(fsaOf("12 Main St, Vaughan, ON L4J 1A1", null)).toBe("L4J");
    expect(fsaOf("12 Main St", "l6a 3b2")).toBe("L6A");
    expect(fsaOf("12 Main St", "")).toBeNull();
  });
});

describe("loaders", () => {
  const pub = { id: "N1234567", city: "Vaughan", cityRegion: "Patterson" };

  it("anonymous: reads the community aggregates only, never the listing's record", async () => {
    respond = () => ({ data: [row()], error: null });
    const r = await loadPeerFacts(pub, false);
    expect(r.group).toBeNull();
    expect(r.community).toHaveLength(1);
    expect(reads).toEqual(["address_peer_facts"]);
  });

  it("consumer: reads the key, then picks the group", async () => {
    respond = (t) =>
      t === "raw_vow_sold"
        ? { data: { city: "Vaughan", city_region: "Patterson", postal_code: "L4J 1A1", unparsed_address: "", property_sub_type: "Detached", bedrooms_above_grade: 3, internet_display_optout: false, internet_address_optout: false }, error: null }
        : { data: [row({ beds: 3, sales: 12 }), row()], error: null };
    const r = await loadPeerFacts(pub, true);
    expect(r.group?.level).toBe("community_type_beds");
    expect(reads).toContain("raw_vow_sold");
  });

  it("consumer: an opted-out record gets no group", async () => {
    respond = (t) =>
      t === "raw_vow_sold"
        ? { data: { city: "Vaughan", city_region: "Patterson", property_sub_type: "Detached", bedrooms_above_grade: 3, internet_display_optout: true, internet_address_optout: false }, error: null }
        : { data: [row({ beds: 3 })], error: null };
    expect((await loadPeerFacts(pub, true)).group).toBeNull();
  });

  it("a failed query yields no rows and no group, and is not cached", async () => {
    respond = () => ({ data: null, error: { message: "permission denied for table address_peer_facts" } });
    expect(await loadPeerFacts(pub, false)).toEqual({ group: null, community: [] });
    respond = () => ({ data: [row()], error: null });
    expect(await getCommunityPeerRows("Vaughan", "Patterson")).toHaveLength(1);
  });

  it("before migration 186 is applied: empty, cached, the page still renders", async () => {
    respond = () => ({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.address_peer_facts' in the schema cache" } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await loadPeerFacts(pub, false)).toEqual({ group: null, community: [] });
    expect(await loadPeerFacts(pub, false)).toEqual({ group: null, community: [] });
    expect(reads).toEqual(["address_peer_facts"]); // the second render read nothing
    warn.mockRestore();
  });

  it("a client that throws yields no rows", async () => {
    throwOnClient = true;
    expect(await loadPeerFacts(pub, true)).toEqual({ group: null, community: [] });
  });
});
