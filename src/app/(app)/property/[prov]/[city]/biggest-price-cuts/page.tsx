/** /property/{prov}/{city}/biggest-price-cuts — see src/components/seo/ListingLeaderboard.tsx. */
import type { Metadata } from "next";
import ListingLeaderboard, { leaderboardMetadata } from "@/components/seo/ListingLeaderboard";

export const revalidate = 3600;
export const dynamicParams = true;

type Params = { params: Promise<{ prov: string; city: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { prov, city } = await params;
  return leaderboardMetadata(prov, city, "biggest-price-cuts");
}

export default async function Page({ params }: Params) {
  const { prov, city } = await params;
  return <ListingLeaderboard prov={prov} city={city} slug="biggest-price-cuts" />;
}
