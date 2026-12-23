/** POST /api/search-group/join { token, name } — accept an invite. One use per link. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { makeRateLimiter } from "@/lib/rateLimit";
import { cleanName, isInviteToken, JOIN_ERRORS } from "@/lib/searchTogether/model";
import { joinGroup } from "@/lib/searchTogether/server";

export const dynamic = "force-dynamic";
const limiter = makeRateLimiter({ windowMs: 60_000, max: 10 });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!limiter.check(user.id).allowed) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; name?: unknown } | null;
  if (!isInviteToken(body?.token)) return NextResponse.json({ error: JOIN_ERRORS.invalid }, { status: 400 });
  const name = cleanName(body?.name);
  if (!name) return NextResponse.json({ error: "Enter your first name" }, { status: 400 });
  try {
    const result = await joinGroup(user.id, name, body!.token as string);
    if (result === "ok" || result === "already") return NextResponse.json({ ok: true });
    return NextResponse.json({ error: JOIN_ERRORS[result] ?? JOIN_ERRORS.invalid }, { status: 409 });
  } catch (e) {
    console.error("[search-group] join:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
