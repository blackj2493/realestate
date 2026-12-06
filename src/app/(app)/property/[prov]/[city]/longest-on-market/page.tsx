/** /property/{prov}/{city}/longest-on-market — see src/components/seo/ListingLeaderboard.tsx. */
import type { Metadata } from "next";
import ListingLeaderboard, { leaderboardMetadata } from "@/components/seo/ListingLeaderboard";

export const revalidate = 3600;
export const dynamicParams = true;

type Params = { params: Promise<{ prov: string; city: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { prov, city } = await params;
  return leaderboardMetadata(prov, city, "longest-on-market");
}

export default async function Page({ params }: Params) {
  const { prov, city } = await params;
  return <ListingLeaderboard prov={prov} city={city} slug="longest-on-market" />;
}
