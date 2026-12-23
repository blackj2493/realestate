/**
 * /join/{token} — accept an invite to search together. Shows who sent it and exactly what
 * each person will see BEFORE anything is shared. Opening the link changes nothing; only the
 * Join button does (link previews and mail scanners open links).
 */
import type { Metadata } from "next";
import Link from "next/link";
import Logo from "@/components/Logo";
import JoinForm from "@/components/searchTogether/JoinForm";
import { getCurrentUser } from "@/lib/supabase/server";
import { loginHref } from "@/lib/auth/loginHref";
import { inviterName } from "@/lib/searchTogether/server";
import { invitePath, JOIN_ERRORS } from "@/lib/searchTogether/model";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Search for a home together · PureProperty",
  description: "See the homes each of you saves, in one place.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [from, user] = await Promise.all([inviterName(token), getCurrentUser()]);
  return (
    <main className="flex min-h-app flex-col items-center bg-background px-4 py-10 text-foreground">
      <Link href="/" aria-label="PureProperty.ca home"><Logo size="md" theme="auto" /></Link>
      <div className="mt-8 w-full max-w-md rounded-2xl border border-border bg-card p-6">
        {from ? (
          <>
            <h1 className="text-xl font-bold">{from} wants to search for a home with you</h1>
            <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
              <li>{from} sees the homes you save and your first name.</li>
              <li>You see the homes {from} saves.</li>
              <li>Anyone in the search can invite others, up to 4 people in total. They see the same.</li>
              <li>Your email, searches and alerts stay private. You can leave at any time.</li>
            </ul>
            {user ? (
              <JoinForm token={token} />
            ) : (
              <Link
                href={loginHref(invitePath(token))}
                rel="nofollow"
                className="mt-5 flex min-h-[44px] items-center justify-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Continue with a free account
              </Link>
            )}
          </>
        ) : (
          <>
            <h1 className="text-xl font-bold">This invite does not work</h1>
            <p className="mt-2 text-sm text-muted-foreground">{JOIN_ERRORS.invalid}</p>
            <Link href="/dashboard" className="mt-4 inline-block text-sm underline">Open your dashboard</Link>
          </>
        )}
      </div>
    </main>
  );
}
