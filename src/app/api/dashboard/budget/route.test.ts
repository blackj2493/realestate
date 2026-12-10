import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/finance/getMortgageRate", () => ({
  getCurrentMortgageRate: vi.fn().mockResolvedValue({ ratePct: 4.69, asOf: "2026-12-01", source: "live" }),
}));

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DELETE, GET, PUT } from "./route";

const mockCreate = vi.mocked(createSupabaseServerClient);

/** Stand-in for the session client: buyer_budget and profiles reads, upsert, delete. */
function makeClient(opts: {
  user: { id: string } | null;
  row?: Record<string, unknown> | null;
  readError?: string;
  goal?: unknown;
  writeError?: string;
}) {
  const upsert = vi.fn(async () => ({ error: opts.writeError ? { message: opts.writeError } : null }));
  const del = vi.fn(() => ({ eq: async () => ({ error: opts.writeError ? { message: opts.writeError } : null }) }));
  const from = vi.fn((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () =>
          table === "buyer_budget"
            ? { data: opts.row ?? null, error: opts.readError ? { message: opts.readError } : null }
            : { data: opts.goal === undefined ? null : { signup_intent: { goal: opts.goal } }, error: null },
      }),
    }),
    upsert,
    delete: del,
  }));
  mockCreate.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: opts.user } }) },
    from,
  } as never);
  return { upsert, del, from };
}

const put = (body: unknown) =>
  PUT(new NextRequest("http://x/api/dashboard/budget", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => vi.clearAllMocks());

describe("GET /api/dashboard/budget", () => {
  it("401s without a session", async () => {
    makeClient({ user: null });
    expect((await GET()).status).toBe(401);
  });

  it("returns the cleaned budget, the goal and the rate", async () => {
    makeClient({
      user: { id: "u1" },
      row: { savings: 150000, income: 180000, monthly_debts: 500, first_time: true, updated_at: "t1" },
      goal: "buying",
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      available: true,
      budget: { savings: 150000, income: 180000, monthlyDebts: 500, firstTime: true },
      updatedAt: "t1",
      goal: "buying",
      rate: { ratePct: 4.69, asOf: "2026-12-01", source: "live" },
    });
  });

  it("returns no budget and no goal for a new account", async () => {
    makeClient({ user: { id: "u1" }, goal: "nonsense" });
    const j = await (await GET()).json();
    expect(j.budget).toBeNull();
    expect(j.goal).toBeNull();
  });

  it("503s when the table is missing, so the card hides", async () => {
    makeClient({ user: { id: "u1" }, readError: 'relation "buyer_budget" does not exist' });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ available: false });
  });
});

describe("PUT /api/dashboard/budget", () => {
  it("401s without a session and writes nothing", async () => {
    const c = makeClient({ user: null });
    expect((await put({ budget: { savings: 1 } })).status).toBe(401);
    expect(c.upsert).not.toHaveBeenCalled();
  });

  it("400s on a bad body or a budget with no savings", async () => {
    const c = makeClient({ user: { id: "u1" } });
    expect((await put("{nope")).status).toBe(400);
    expect((await put({ budget: { income: 100000 } })).status).toBe(400);
    expect((await put({ budget: { savings: 99_000_000 } })).status).toBe(400);
    expect(c.upsert).not.toHaveBeenCalled();
  });

  it("413s on an oversized body", async () => {
    makeClient({ user: { id: "u1" } });
    expect((await put("x".repeat(3_000))).status).toBe(413);
  });

  it("stores only the cleaned figures, for the session user", async () => {
    const c = makeClient({ user: { id: "u1" } });
    const res = await put({ budget: { savings: "150k", income: "", monthlyDebts: "500", firstTime: true, user_id: "someone-else" } });
    expect(res.status).toBe(200);
    expect(c.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "u1", savings: 150000, income: null, monthly_debts: 500, first_time: true })
    );
  });

  it("500s with a plain message when the write fails", async () => {
    makeClient({ user: { id: "u1" }, writeError: "boom" });
    const res = await put({ budget: { savings: 1000 } });
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("boom");
  });
});

describe("DELETE /api/dashboard/budget", () => {
  it("deletes the session user's row", async () => {
    const c = makeClient({ user: { id: "u1" } });
    const res = await DELETE(new NextRequest("http://x/api/dashboard/budget", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(c.del).toHaveBeenCalled();
  });

  it("401s without a session", async () => {
    makeClient({ user: null });
    expect((await DELETE(new NextRequest("http://x/api/dashboard/budget", { method: "DELETE" }))).status).toBe(401);
  });
});
