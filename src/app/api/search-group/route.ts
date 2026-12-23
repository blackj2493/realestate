/**
 * Search together API. The user id comes from the session only.
 *
 *   GET                    → { group, homes }   homes = what the other people saved
 *   POST   { name }        → { group, homes }   makes the invite link (replaces an open one)
 *   DELETE                 → { ok }             leaves the group
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { makeRateLimiter } from "@/lib/rateLimit";
import { cleanName, MAX_PEOPLE } from "@/lib/searchTogether/model";
import { createInvite, leaveGroup, loadSearchGroup } from "@/lib/searchTogether/server";

export const dynamic = "force-dynamic";
const invites = makeRateLimiter({ windowMs: 60_000, max: 10 });
const signedOut = () => NextResponse.json({ error: "Not signed in" }, { status: 401 });
const failed = (where: string, e: unknown) => {
  console.error(`[search-group] ${where}:`, e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
};

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  try {
    return NextResponse.json(await loadSearchGroup(user.id));
  } catch (e) {
    return failed("load", e);
  }
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  if (!invites.check(user.id).allowed) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null;
  const name = cleanName(body?.name);
  if (!name) return NextResponse.json({ error: "Enter your first name" }, { status: 400 });
  try {
    if ((await createInvite(user.id, name)) === "full") {
      return NextResponse.json({ error: `This search already has ${MAX_PEOPLE} people.` }, { status: 409 });
    }
    return NextResponse.json(await loadSearchGroup(user.id));
  } catch (e) {
    return failed("invite", e);
  }
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  try {
    await leaveGroup(user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failed("leave", e);
  }
}
