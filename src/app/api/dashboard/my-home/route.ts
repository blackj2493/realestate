/**
 * GET/PUT/DELETE /api/dashboard/my-home — the signed-in user's own home (migration 185) and
 * what the market says about it (lib/dashboard/myHome.ts).
 *
 *   GET     { available, home, facts, locked, goal, suggestedAddress }
 *   PUT     { address, subType, beds }  → the server resolves the address (geocoder + nearby
 *           sold communities) and stores THAT, never client coordinates. 422 when not found.
 *   DELETE  removes the home.
 *
 * Gating: the home row is the user's own data (session client, owner-only RLS). The facts mix
 * VOW (sold range, nearby sales, temperature: consumers only, access logged) and IDX (homes
 * for sale: everyone signed in). Non-consumers get `locked: true` and only the IDX fact.
 *
 * `available: false` (503) = the table is missing (migration 185 unapplied) or the read
 * failed: the dashboard hides the section rather than offer a form that cannot save.
 */
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { logVowAccess } from "@/lib/audit/vowAccessLog";
import { isSignupGoal } from "@/lib/auth/signupIntent";
import { clientIpFrom, makeRateLimiter } from "@/lib/rateLimit";
import { cleanHomeInput, homeFromRow } from "@/lib/dashboard/myHome";
import { buildHomeFacts, resolveHome } from "@/lib/dashboard/myHomeServer";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

// Each PUT geocodes (a paid Mapbox call). 10 a minute is far above a person.
const writeLimiter = makeRateLimiter({ windowMs: 60_000, max: 10 });

const COLUMNS = "address, unit, city, city_region, postal, lat, lng, sub_type, beds";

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

  const [homeRes, profileRes, consumer] = await Promise.all([
    supabase.from("owner_home").select(COLUMNS).eq("user_id", user.id).maybeSingle(),
    supabase.from("profiles").select("signup_intent").eq("id", user.id).maybeSingle(),
    getConsumer(),
  ]);
  if (homeRes.error) {
    console.error("[dashboard/my-home] read failed:", homeRes.error.message);
    return NextResponse.json({ available: false }, { status: 503, headers: NO_STORE });
  }

  const intent = profileRes.data?.signup_intent as { goal?: unknown; address?: unknown } | null;
  const goal = isSignupGoal(intent?.goal) ? intent.goal : null;
  // A seller named their home at signup: offer it, so setting it up is one tap.
  const suggestedAddress =
    goal === "selling" && typeof intent?.address === "string" && intent.address.trim() ? intent.address.trim() : null;

  const home = homeFromRow(homeRes.data);
  const withVow = consumer.isConsumer;
  let facts = null;
  if (home) {
    if (withVow) await logVowAccess(user.id, "dashboard:my-home");
    facts = await buildHomeFacts(home, { withVow });
  }
  return NextResponse.json(
    { available: true, home, facts, locked: !withVow, goal, suggestedAddress },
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
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* fall through */
  }
  const input = cleanHomeInput(body);
  if (!input) {
    return NextResponse.json({ error: "Enter a street address with a house number, and pick the home type." }, { status: 400 });
  }

  let home;
  try {
    home = await resolveHome(input);
  } catch (e) {
    console.error("[dashboard/my-home] resolve threw:", (e as Error)?.message ?? e);
    return NextResponse.json({ error: "Could not look up that address. Try again." }, { status: 500 });
  }
  if (!home) {
    return NextResponse.json(
      { error: "We could not find that address in Ontario. Check the house number and street, and add the city." },
      { status: 422 }
    );
  }

  const { error } = await supabase.from("owner_home").upsert({
    user_id: user.id,
    address: home.address,
    unit: home.unit,
    city: home.city,
    city_region: home.cityRegion,
    postal: home.postal,
    lat: home.lat,
    lng: home.lng,
    sub_type: home.subType,
    beds: home.beds,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    console.error("[dashboard/my-home] save failed:", error.message);
    return NextResponse.json({ error: "Could not save your home. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, home }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  const gate = writeLimiter.check(clientIpFrom(req));
  if (!gate.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } });
  }
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { error } = await supabase.from("owner_home").delete().eq("user_id", user.id);
  if (error) {
    console.error("[dashboard/my-home] delete failed:", error.message);
    return NextResponse.json({ error: "Could not remove your home. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
