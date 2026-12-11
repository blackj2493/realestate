import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/auth/requireConsumer", () => ({ getConsumer: vi.fn() }));
vi.mock("@/lib/audit/vowAccessLog", () => ({ logVowAccess: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/dashboard/myHomeServer", () => ({ resolveHome: vi.fn(), buildHomeFacts: vi.fn() }));

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { logVowAccess } from "@/lib/audit/vowAccessLog";
import { buildHomeFacts, resolveHome } from "@/lib/dashboard/myHomeServer";
import { DELETE, GET, PUT } from "./route";

const ROW = { address: "34 Circus Crescent", unit: null, city: "Brampton", city_region: "Northwest Brampton", postal: "L7A4V6", lat: 43.7, lng: -79.8, sub_type: "Townhouse", beds: 3 };
const HOME = { address: "34 Circus Crescent", unit: null, city: "Brampton", cityRegion: "Northwest Brampton", postal: "L7A4V6", lat: 43.7, lng: -79.8, subType: "Townhouse", beds: 3 };

function makeClient(opts: { user: { id: string } | null; row?: unknown; readError?: string; intent?: unknown; writeError?: string }) {
  const upsert = vi.fn(async () => ({ error: opts.writeError ? { message: opts.writeError } : null }));
  const del = vi.fn(() => ({ eq: async () => ({ error: opts.writeError ? { message: opts.writeError } : null }) }));
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: opts.user } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === "owner_home"
              ? { data: opts.row ?? null, error: opts.readError ? { message: opts.readError } : null }
              : { data: opts.intent === undefined ? null : { signup_intent: opts.intent }, error: null },
        }),
      }),
      upsert,
      delete: del,
    }),
  } as never);
  return { upsert, del };
}

const put = (body: unknown) =>
  PUT(new NextRequest("http://x/api/dashboard/my-home", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getConsumer).mockResolvedValue({ user: { id: "u1" }, isConsumer: true } as never);
  vi.mocked(buildHomeFacts).mockResolvedValue({ range: null, sales: [], forSale: { total: 12, radiusKm: 2 }, competition: null, priceChange: null, temperature: null });
});

describe("GET /api/dashboard/my-home", () => {
  it("401s without a session", async () => {
    makeClient({ user: null });
    expect((await GET()).status).toBe(401);
  });

  it("returns the home with facts, and logs the VOW read", async () => {
    makeClient({ user: { id: "u1" }, row: ROW, intent: { goal: "selling", address: "34 Circus Cres" } });
    const j = await (await GET()).json();
    expect(j).toMatchObject({ available: true, home: HOME, locked: false, goal: "selling", suggestedAddress: "34 Circus Cres" });
    expect(buildHomeFacts).toHaveBeenCalledWith(expect.objectContaining({ address: "34 Circus Crescent" }), { withVow: true });
    expect(logVowAccess).toHaveBeenCalledWith("u1", "dashboard:my-home");
  });

  it("locks the VOW facts for a non-consumer and logs nothing", async () => {
    vi.mocked(getConsumer).mockResolvedValue({ user: { id: "u1" }, isConsumer: false } as never);
    makeClient({ user: { id: "u1" }, row: ROW });
    const j = await (await GET()).json();
    expect(j.locked).toBe(true);
    expect(buildHomeFacts).toHaveBeenCalledWith(expect.anything(), { withVow: false });
    expect(logVowAccess).not.toHaveBeenCalled();
  });

  it("offers no address to a buyer, and runs no facts without a home", async () => {
    makeClient({ user: { id: "u1" }, intent: { goal: "buying", address: "1 Main St" } });
    const j = await (await GET()).json();
    expect(j).toMatchObject({ home: null, facts: null, goal: "buying", suggestedAddress: null });
    expect(buildHomeFacts).not.toHaveBeenCalled();
  });

  it("503s when the table is missing, so the section hides", async () => {
    makeClient({ user: { id: "u1" }, readError: 'relation "owner_home" does not exist' });
    expect((await GET()).status).toBe(503);
  });
});

describe("PUT /api/dashboard/my-home", () => {
  it("400s on a bad body before any geocode", async () => {
    const c = makeClient({ user: { id: "u1" } });
    expect((await put("{nope")).status).toBe(400);
    expect((await put({ address: "Circus Cres", subType: "Townhouse" })).status).toBe(400);
    expect(resolveHome).not.toHaveBeenCalled();
    expect(c.upsert).not.toHaveBeenCalled();
  });

  it("422s when the address cannot be found", async () => {
    makeClient({ user: { id: "u1" } });
    vi.mocked(resolveHome).mockResolvedValue(null);
    expect((await put({ address: "99999 Nowhere Rd", subType: "Detached" })).status).toBe(422);
  });

  it("stores the server-resolved home, never client coordinates", async () => {
    const c = makeClient({ user: { id: "u1" } });
    vi.mocked(resolveHome).mockResolvedValue(HOME as never);
    const res = await put({ address: "34 Circus Cres, Brampton", subType: "Townhouse", beds: 3, lat: 0, lng: 0, user_id: "other" });
    expect(res.status).toBe(200);
    expect(c.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u1", lat: 43.7, lng: -79.8, city_region: "Northwest Brampton", sub_type: "Townhouse" }));
  });

  it("500s with a plain message when the geocode throws", async () => {
    makeClient({ user: { id: "u1" } });
    vi.mocked(resolveHome).mockRejectedValue(new Error("mapbox down"));
    const res = await put({ address: "34 Circus Cres", subType: "Townhouse" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("mapbox");
  });

  it("401s without a session", async () => {
    makeClient({ user: null });
    expect((await put({ address: "34 Circus Cres", subType: "Townhouse" })).status).toBe(401);
  });
});

describe("DELETE /api/dashboard/my-home", () => {
  it("removes the session user's home", async () => {
    const c = makeClient({ user: { id: "u1" } });
    expect((await DELETE(new NextRequest("http://x/api/dashboard/my-home", { method: "DELETE" }))).status).toBe(200);
    expect(c.del).toHaveBeenCalled();
  });
});
