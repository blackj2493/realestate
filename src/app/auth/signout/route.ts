/** Sign the current user out and return to the home page. */

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getServiceRoleClient } from '@/lib/supabase/client';
import { isPushId, PUSH_COOKIE } from '@/lib/push/cookie';

/** Alerts name homes this account saved: a signed-out device must stop getting them. Never blocks the sign-out. */
async function stopPushOnThisDevice(): Promise<void> {
  const id = (await cookies()).get(PUSH_COOKIE)?.value;
  if (!isPushId(id)) return;
  try {
    const { error } = await getServiceRoleClient().from('push_subscriptions').delete().eq('id', id);
    if (error) console.error('[signout] push removal failed:', error.message);
  } catch (e) {
    console.error('[signout] push removal failed:', e instanceof Error ? e.message : e);
  }
}

export async function POST(request: Request) {
  await stopPushOnThisDevice();
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  const { origin } = new URL(request.url);
  const res = NextResponse.redirect(`${origin}/`, { status: 303 });
  res.cookies.delete(PUSH_COOKIE);
  return res;
}

// GET is non-mutating on purpose: sign-out happens via the POST form (CSRF-safe).
// Pasting/navigating to this URL directly just bounces home instead of showing a bare 405.
export async function GET(request: Request) {
  const { origin } = new URL(request.url);
  return NextResponse.redirect(`${origin}/`, { status: 303 });
}
