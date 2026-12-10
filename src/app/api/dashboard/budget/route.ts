/**
 * GET/PUT/DELETE /api/dashboard/budget — the signed-in user's budget profile (migration 184,
 * rules in lib/dashboard/budget.ts).
 *
 * GET also returns what the dashboard needs to USE the budget, so the card makes one call:
 * today's 5-year fixed rate, and the signup goal (profiles.signup_intent) so a seller or a
 * renter is not asked about a purchase budget.
 *
 * RLS (owner-only) does the authorization; the session client is used throughout, so this
 * route can never read or write another user's row. Income is never logged.
 *
 * `available: false` (503) means the table is not there yet (migration 184 unapplied) or the
 * read failed: the dashboard hides the card rather than offer a form that cannot save.
 */
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentMortgageRate } from "@/lib/finance/getMortgageRate";
import { cleanBudget } from "@/lib/dashboard/budget";
import { isSignupGoal } from "@/lib/auth/signupIntent";
import { clientIpFrom, makeRateLimiter } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

// Edits are a form save, not typing: 20 a minute is far above a person.
const writeLimiter = makeRateLimiter({ windowMs: 60_000, max: 20 });

async function session() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET() {
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  const [budgetRes, profileRes, rate] = await Promise.all([
    supabase
      .from("buyer_budget")
      .select("savings, income, monthly_debts, first_time, updated_at")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("profiles").select("signup_intent").eq("id", user.id).maybeSingle(),
    getCurrentMortgageRate(),
  ]);

  if (budgetRes.error) {
    console.error("[dashboard/budget] read failed:", budgetRes.error.message);
    return NextResponse.json({ available: false }, { status: 503, headers: NO_STORE });
  }

  // The goal is a nicety: a failed profile read just means "ask everyone".
  const rawGoal = (profileRes.data?.signup_intent as { goal?: unknown } | null)?.goal;
  return NextResponse.json(
    {
      available: true,
      budget: budgetRes.data ? cleanBudget(budgetRes.data) : null,
      updatedAt: budgetRes.data?.updated_at ?? null,
      goal: isSignupGoal(rawGoal) ? rawGoal : null,
      rate: { ratePct: rate.ratePct, asOf: rate.asOf, source: rate.source },
    },
    { headers: NO_STORE }
  );
}

export async function PUT(req: NextRequest) {
  const gate = writeLimiter.check(clientIpFrom(req));
  if (!gate.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } });
  }
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const raw = await req.text();
  if (raw.length > 2_048) return NextResponse.json({ error: "Body too large" }, { status: 413 });
  let body: { budget?: unknown } | null = null;
  try {
    body = JSON.parse(raw) as { budget?: unknown };
  } catch {
    /* fall through */
  }
  const budget = cleanBudget(body?.budget);
  if (!budget) {
    return NextResponse.json({ error: "Enter your savings as a dollar amount. Income and debts are optional." }, { status: 400 });
  }

  const updatedAt = new Date().toISOString();
  const { error } = await supabase.from("buyer_budget").upsert({
    user_id: user.id,
    savings: budget.savings,
    income: budget.income,
    monthly_debts: budget.monthlyDebts,
    first_time: budget.firstTime,
    updated_at: updatedAt,
  });
  if (error) {
    console.error("[dashboard/budget] save failed:", error.message);
    return NextResponse.json({ error: "Could not save your budget. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, budget, updatedAt }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  const gate = writeLimiter.check(clientIpFrom(req));
  if (!gate.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } });
  }
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { error } = await supabase.from("buyer_budget").delete().eq("user_id", user.id);
  if (error) {
    console.error("[dashboard/budget] delete failed:", error.message);
    return NextResponse.json({ error: "Could not clear your budget. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
