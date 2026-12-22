/**
 * CACHED anonymous listing route (2026-12-21, Vercel cost). Never linked and never
 * requested directly: the middleware REWRITES /properties/{id} (and the descriptive
 * /property/... URL) here for a visitor with no auth cookie, no query string and no lens
 * cookie. A direct request to /anon/... gets a 404 from the middleware.
 *
 * Crawlers make most of the requests to listing pages. Before this route, each one was a
 * full server render. Now one render per listing per 6 hours serves them all from the CDN.
 *
 * VOW SAFETY: `anonymous` skips getConsumer(), and force-static makes cookies() and
 * headers() return empty values, so this HTML is always the public view.
 * Canonical and JSON-LD come from the listing payload, not from this path.
 */
import type { Metadata } from "next";
import ListingPage, { listingMetadata } from "@/app/(app)/properties/[id]/ListingPage";

export const dynamic = "force-static";
/**
 * 6 hours (2026-12-22, Vercel cost): at 1 hour, refreshes were about a third of all ISR
 * writes (19K in 12 h). The data under it (getListingDetailCached) is at most 1 hour older,
 * so the worst case is about 7 hours, inside IDX §6.3(h) (refresh within 24 h). The address
 * route uses 12 hours. Signed-in visitors get the dynamic route and are not affected.
 * Must stay a number literal: Next reads it at build time.
 */
export const revalidate = 21600;
export const dynamicParams = true;

/** No listing is built at deploy time; each is rendered on its first request, then cached. */
export async function generateStaticParams(): Promise<{ id: string }[]> {
  return [];
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return listingMetadata(id);
}

export default async function AnonPropertyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ListingPage id={id} anonymous />;
}
