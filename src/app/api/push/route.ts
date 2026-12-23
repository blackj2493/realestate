/**
 * Push alerts for saved homes, one switch per browser (migration 188). User id from the session only.
 *
 *   GET                       → { on }    is THIS browser on, for THIS account
 *   POST   PushSubscription   → { on: true }
 *   DELETE                    → { on: false }
 */
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/supabase/server";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { makeRateLimiter } from "@/lib/rateLimit";
import { parseSubscription } from "@/lib/push/model";
import { PUSH_PUBLIC_KEY } from "@/lib/push/publicKey";
import { isPushId, PUSH_COOKIE, PUSH_COOKIE_OPTIONS } from "@/lib/push/cookie";

export const dynamic = "force-dynamic";
const MAX_DEVICES = 10;
const limiter = makeRateLimiter({ windowMs: 60_000, max: 10 });
const signedOut = () => NextResponse.json({ error: "Not signed in" }, { status: 401 });
const failed = (where: string, message: string) => {
  console.error(`[push] ${where}:`, message);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
};

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  const id = (await cookies()).get(PUSH_COOKIE)?.value;
  if (!isPushId(id)) return NextResponse.json({ on: false });
  const { data, error } = await getServiceRoleClient()
    .from("push_subscriptions").select("id").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) return failed("read", error.message);
  return NextResponse.json({ on: !!data });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  if (!PUSH_PUBLIC_KEY) return NextResponse.json({ error: "Alerts are not available yet." }, { status: 503 });
  if (!limiter.check(user.id).allowed) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const sub = parseSubscription(await req.json().catch(() => null));
  if (!sub) return NextResponse.json({ error: "This browser cannot get alerts." }, { status: 400 });

  const sb = getServiceRoleClient();
  // The endpoint identifies the browser. If somebody else used it before, it is this person's now.
  const { data, error } = await sb
    .from("push_subscriptions")
    .upsert({ user_id: user.id, ...sub, created_at: new Date().toISOString() }, { onConflict: "endpoint" })
    .select("id")
    .single();
  if (error) return failed("save", error.message);

  const old = await sb
    .from("push_subscriptions").select("id").eq("user_id", user.id)
    .order("created_at", { ascending: false }).range(MAX_DEVICES, MAX_DEVICES + 50);
  if (old.data?.length) await sb.from("push_subscriptions").delete().in("id", old.data.map((r) => r.id));

  const res = NextResponse.json({ on: true });
  res.cookies.set(PUSH_COOKIE, data.id as string, PUSH_COOKIE_OPTIONS);
  return res;
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return signedOut();
  const id = (await cookies()).get(PUSH_COOKIE)?.value;
  if (isPushId(id)) {
    const { error } = await getServiceRoleClient().from("push_subscriptions").delete().eq("id", id).eq("user_id", user.id);
    if (error) return failed("delete", error.message);
  }
  const res = NextResponse.json({ on: false });
  res.cookies.delete(PUSH_COOKIE);
  return res;
}
