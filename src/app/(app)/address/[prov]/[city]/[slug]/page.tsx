/**
 * /address/{prov}/{city}/{slug} — the DYNAMIC address route: per request, reads the session.
 *
 * The middleware sends a visitor here when they have an auth cookie, a query string, or a
 * key-less slug (the profile ladder can redirect). Everyone else gets the cached copy at
 * /anon/address/... (anonCacheRewrite in src/lib/cache/anonPageCache.ts). The page body
 * is AddressRecordPage.tsx.
 */
import type { Metadata } from "next";
import AddressRecordPage, { addressMetadata } from "./AddressRecordPage";

export const dynamic = "force-dynamic"; // render depends on auth (anon vs consumer)

type Params = Promise<{ prov: string; city: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { prov, city, slug } = await params;
  return addressMetadata(prov, city, slug);
}

export default async function AddressPage({ params }: { params: Params }) {
  const { prov, city, slug } = await params;
  return <AddressRecordPage prov={prov} city={city} slug={slug} anonymous={false} />;
}
