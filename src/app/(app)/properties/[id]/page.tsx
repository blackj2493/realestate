/**
 * /properties/[id] — the DYNAMIC listing route: per request, reads the session.
 *
 * The middleware sends a visitor here when they have an auth cookie, a query string or a
 * persisted lens cookie. Everyone else gets the cached copy at /anon/properties/[id]
 * (anonCacheRewrite in src/lib/cache/anonPageCache.ts). The page body is ListingPage.tsx.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { LENS_COOKIE } from "@/lib/personas/lensPersistence";
import ListingPage, { listingMetadata } from "./ListingPage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return listingMetadata(id);
}

export default async function PropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lens?: string }>;
}) {
  const { id } = await params;
  const { lens } = await searchParams;
  const cookieStore = await cookies();
  return <ListingPage id={id} lensParam={lens} lensCookie={cookieStore.get(LENS_COOKIE)?.value} anonymous={false} />;
}
