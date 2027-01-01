import type { MetadataRoute } from "next";
import { SLOWED_CRAWLERS } from "@/lib/seo/trainingCrawlers";
import { ADDRESS_SITEMAP_SHARDS } from "@/lib/sold/addressSitemapShards";
import { listingShardsToDeclare } from "@/lib/listings/listingSitemapShards";
import { countListingSitemapRows } from "@/lib/listings/listingSitemapCount";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");

// /anon/ holds the cached anonymous copies (src/lib/cache/anonPageCache.ts). They are reached
// only through a middleware rewrite and 404 when requested directly; listed here as well so
// no crawler ever spends a request on them.
const DISALLOW = ["/api/", "/dashboard", "/login", "/register", "/apply", "/share/", "/join/", "/anon/"];

/**
 * Crawlers BLOCKED from the whole site (2026-12-21, Vercel cost). Each sent thousands of
 * full page renders a day (12 h on 2026-12-21: Baiduspider 4.3K, YandexBot 2.7K, SE Ranking
 * 0.9K) and none serves Ontario home buyers: Baidu and Yandex are the China and Russia
 * search engines, SE Ranking is an SEO tool. Google, Bing and every AI search agent keep
 * full access. All three document that they obey robots.txt.
 */
export const BLOCKED_CRAWLERS = ["Baiduspider", "YandexBot", "Yandex", "SERankingBacklinksBot"];

/**
 * Bulk AI-training crawlers, slowed — not blocked (src/lib/seo/trainingCrawlers.ts has the
 * 2026-11-24 incident). Crawl-delay is non-standard: Anthropic documents that ClaudeBot
 * honours it; the others may ignore it, and middleware.ts also sheds them on the
 * Typesense-heavy pages. A named group REPLACES the "*" group for that bot, so it repeats
 * DISALLOW.
 */
export { SLOWED_CRAWLERS };
export const CRAWL_DELAY_SECONDS = 2;

/**
 * Anthropic's two crawlers get their own, longer delays (2027-01-01, Vercel cost). In one day
 * Claude-SearchBot made 84K requests (1 a second) and ClaudeBot 42K (exactly its 2 s delay):
 * about 70% of all requests. Almost every one is a different listing or address page, so each
 * one writes a new cached copy, and ISR writes were the largest item on the Vercel bill.
 *
 * Slowed, NOT blocked: Claude-SearchBot feeds Claude's search answers, so it stays at the
 * faster of the two. Anthropic documents Crawl-delay support, with ClaudeBot as its example;
 * check in Vercel > Firewall > Bot Management that Claude-SearchBot follows it too.
 * Claude-User (a person asked Claude to open a page) has no delay.
 */
export const CLAUDE_CRAWL_DELAYS: Record<string, number> = { "Claude-SearchBot": 5, ClaudeBot: 10 };

/**
 * Hourly, because the number of listing shards named below follows the live listing count
 * (see listingShardsToDeclare). A failed count names every shard.
 */
export const revalidate = 3600;

export default async function robots(): Promise<MetadataRoute.Robots> {
  const listingShards = listingShardsToDeclare(await countListingSitemapRows());
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: DISALLOW },
      // Each bot appears in ONE group only: two groups for one bot would give it two delays.
      {
        userAgent: SLOWED_CRAWLERS.filter((ua) => !(ua in CLAUDE_CRAWL_DELAYS)),
        allow: "/",
        disallow: DISALLOW,
        crawlDelay: CRAWL_DELAY_SECONDS,
      },
      ...Object.entries(CLAUDE_CRAWL_DELAYS).map(([userAgent, crawlDelay]) => ({ userAgent, allow: "/", disallow: DISALLOW, crawlDelay })),
      { userAgent: BLOCKED_CRAWLERS, disallow: "/" },
    ],
    // The /address tree is sharded (generateSitemaps in app/addresses/sitemap.ts) —
    // the protocol caps one file at 50,000 URLs. Every shard has to be named here or
    // Google never fetches it, so the count comes from the module the route uses too.
    //
    // /data/sitemap.xml is separate from the root file on purpose (see app/data/sitemap.ts):
    // Search Console reports coverage per sitemap, and eleven high-value pages mixed into
    // ~47,600 listing URLs could not be observed. Submit it in Search Console as well —
    // declaring it here gets it crawled, but only a submitted sitemap gets a coverage row.
    // Listings are sharded too, and for the harder reason: /sitemap.xml had reached
    // 47,646 of the 50,000 cap, where Google rejects the WHOLE file and every hub in it
    // goes undiscovered with a green build. Same one-module-two-importers rule as above,
    // with one difference: only the shards the live count reaches are NAMED. The route
    // still renders all of them, so a named shard is never a 404 — but an empty one that
    // robots.txt names shows in Search Console as "Missing XML tag" (2026-12-13).
    sitemap: [
      `${SITE_URL}/sitemap.xml`,
      `${SITE_URL}/data/sitemap.xml`,
      ...Array.from({ length: listingShards }, (_, i) => `${SITE_URL}/listings/sitemap/${i}.xml`),
      ...Array.from({ length: ADDRESS_SITEMAP_SHARDS }, (_, i) => `${SITE_URL}/addresses/sitemap/${i}.xml`),
    ],
    host: SITE_URL,
  };
}
