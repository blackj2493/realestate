import { describe, it, expect, vi, beforeEach } from "vitest";

// The /address page 404s (or noindexes) whenever getSoldPublicByKey returns null. These
// tests pin down WHEN it may return null: only when no displayable record exists — never
// because the Typesense cache failed to answer.

const search = vi.fn();
vi.mock("typesense", () => ({
  default: {
    Client: vi.fn().mockImplementation(function () {
      return { collections: () => ({ documents: () => ({ search }) }) };
    }),
  },
}));

const maybeSingle = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  getServiceRoleClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));

vi.mock("@/lib/postalCodes", () => ({ loadPostalCodes: vi.fn(), getCoordinates: () => null }));

import { getSoldPublicByKey } from "./soldByKey";

const archiveRow = (key: string, over: Record<string, unknown> = {}) => ({
  listing_key: key,
  unparsed_address: "1 Test Street, Oshawa, ON",
  city: "Oshawa",
  city_region: "Durham",
  postal_code: null,
  photos: null,
  mls_status: "Sold",
  txn_type: "For Sale",
  internet_display: null,
  internet_address_display: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TYPESENSE_ADMIN_API_KEY = "test";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// getSoldPublicByKey is memoized per key, so every test uses its own key.
describe("getSoldPublicByKey", () => {
  it("serves the archive record when Typesense ERRORS, instead of returning null", async () => {
    search.mockRejectedValue(new Error("timeout of 10000ms exceeded"));
    maybeSingle.mockResolvedValue({ data: archiveRow("E10000001"), error: null });

    const pub = await getSoldPublicByKey("E10000001");
    expect(pub?.id).toBe("E10000001");
    expect(pub?.city).toBe("Oshawa");
  });

  it("still returns null when Typesense errors AND the seller opted out", async () => {
    search.mockRejectedValue(new Error("503"));
    maybeSingle.mockResolvedValue({ data: archiveRow("E10000002", { internet_address_display: "false" }), error: null });

    expect(await getSoldPublicByKey("E10000002")).toBeNull();
  });

  it("falls back to the archive on a plain cache miss (unchanged)", async () => {
    search.mockResolvedValue({ hits: [] });
    maybeSingle.mockResolvedValue({ data: archiveRow("E10000003"), error: null });

    expect((await getSoldPublicByKey("E10000003"))?.id).toBe("E10000003");
  });

  it("returns null when neither source has the key", async () => {
    search.mockResolvedValue({ hits: [] });
    maybeSingle.mockResolvedValue({ data: null, error: null });

    expect(await getSoldPublicByKey("E10000004")).toBeNull();
  });

  it("logs an archive read error rather than passing it off as a missing record", async () => {
    search.mockRejectedValue(new Error("503"));
    maybeSingle.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } });

    expect(await getSoldPublicByKey("E10000005")).toBeNull();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("statement timeout"));
  });
});
