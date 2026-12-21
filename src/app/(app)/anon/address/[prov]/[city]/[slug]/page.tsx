/**
 * CACHED anonymous address route (2026-12-21, Vercel cost). Never linked and never
 * requested directly: the middleware REWRITES a keyed /address/... URL here for a visitor
 * with no auth cookie and no query string. A direct request to /anon/... gets a 404.
 *
 * Address pages are the most-crawled pages on the site. One render every 12 hours serves
 * every crawler and anonymous reader from the CDN. Not longer: the page shows nearby homes
 * FOR SALE (IDX data), and IDX §6.3(h) requires displayed data to refresh within 24 hours.
 * 12 h leaves room for a stale copy that is served once while the next one renders.
 *
 * VOW SAFETY: `anonymous` skips getConsumer(), and force-static makes cookies() and
 * headers() return empty values, so this HTML is always the public view (address,
 * neighbourhood context, redacted teaser). Canonical is built from the same params.
 */
import type { Metadata } from "next";
import AddressRecordPage, { addressMetadata } from "@/app/(app)/address/[prov]/[city]/[slug]/AddressRecordPage";

export const dynamic = "force-static";
/** 12 hours: see the header (IDX §6.3(h)). */
export const revalidate = 43200;
export const dynamicParams = true;

type Params = Promise<{ prov: string; city: string; slug: string }>;

/** No address is built at deploy time; each is rendered on its first request, then cached. */
export async function generateStaticParams(): Promise<{ prov: string; city: string; slug: string }[]> {
  return [];
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { prov, city, slug } = await params;
  return addressMetadata(prov, city, slug);
}

export default async function AnonAddressPage({ params }: { params: Params }) {
  const { prov, city, slug } = await params;
  return <AddressRecordPage prov={prov} city={city} slug={slug} anonymous />;
}
