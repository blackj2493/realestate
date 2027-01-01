import { describe, it, expect, vi, beforeEach } from "vitest";

const countMock = vi.fn<() => Promise<number | null>>();
vi.mock("@/lib/listings/listingSitemapCount", () => ({ countListingSitemapRows: () => countMock() }));

import robots, { CLAUDE_CRAWL_DELAYS, SLOWED_CRAWLERS, BLOCKED_CRAWLERS } from "./robots";
import { ADDRESS_SITEMAP_SHARDS } from "@/lib/sold/addressSitemapShards";
import { LISTING_SITEMAP_SHARDS } from "@/lib/listings/listingSitemapShards";

describe("robots.txt", () => {
  beforeEach(() => {
    countMock.mockReset();
    countMock.mockResolvedValue(null);
  });

  it("names EVERY address sitemap shard", async () => {
    const { sitemap } = (await robots());
    const declared = (sitemap as string[]).filter((u) => u.includes("/addresses/sitemap/"));
    // A shard the route renders but robots.txt omits is a file Google never fetches.
    expect(declared).toHaveLength(ADDRESS_SITEMAP_SHARDS);
    for (let i = 0; i < ADDRESS_SITEMAP_SHARDS; i++) {
      expect(declared).toContain(`https://www.pureproperty.ca/addresses/sitemap/${i}.xml`);
    }
  });

  it("names EVERY listing sitemap shard when the live count is unavailable", async () => {
    const { sitemap } = (await robots());
    const declared = (sitemap as string[]).filter((u) => u.includes("/listings/sitemap/"));
    // Same invariant as the address shards, and the same one module feeds both sides.
    // A shard robots.txt omits is a file Google never fetches; one it names that the
    // route does not render is a 404 in Search Console.
    expect(declared).toHaveLength(LISTING_SITEMAP_SHARDS);
    for (let i = 0; i < LISTING_SITEMAP_SHARDS; i++) {
      expect(declared).toContain(`https://www.pureproperty.ca/listings/sitemap/${i}.xml`);
    }
  });

  it("declares the /data desk sitemap, which Search Console reports on separately", async () => {
    const { sitemap } = (await robots());
    expect(sitemap as string[]).toContain("https://www.pureproperty.ca/data/sitemap.xml");
  });

  it("no longer points at the single unsharded file that no longer exists", async () => {
    const { sitemap } = (await robots());
    expect(sitemap as string[]).not.toContain("https://www.pureproperty.ca/addresses/sitemap.xml");
    expect(sitemap as string[]).toContain("https://www.pureproperty.ca/sitemap.xml");
  });

  it("slows the bulk AI-training crawlers but keeps the same disallow list", async () => {
    const rules = (await robots()).rules as { userAgent: string | string[]; disallow?: string[]; crawlDelay?: number }[];
    const star = rules.find((r) => r.userAgent === "*")!;
    for (const ua of [...SLOWED_CRAWLERS, ...Object.keys(CLAUDE_CRAWL_DELAYS)]) {
      const groups = rules.filter((r) => [r.userAgent].flat().includes(ua));
      expect(groups, ua).toHaveLength(1);
      expect(groups[0].crawlDelay).toBeGreaterThan(0);
      // A named group replaces "*" for that bot: a missing entry would open /api/ to it.
      expect(groups[0].disallow).toEqual(star.disallow);
    }
    expect(star.crawlDelay).toBeUndefined();
  });

  it("slows Claude-SearchBot without blocking it, and less than the training crawler", async () => {
    const rules = (await robots()).rules as { userAgent: string | string[]; allow?: string; crawlDelay?: number }[];
    const search = rules.find((r) => r.userAgent === "Claude-SearchBot")!;
    const training = rules.find((r) => r.userAgent === "ClaudeBot")!;
    expect(search).toMatchObject({ allow: "/", crawlDelay: 5 });
    expect(training.crawlDelay).toBe(10);
  });

  it("leaves the other AI search/assistant agents at full speed (they drive citations)", () => {
    for (const ua of ["Claude-User", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Googlebot"]) {
      expect(SLOWED_CRAWLERS).not.toContain(ua);
      expect(CLAUDE_CRAWL_DELAYS).not.toHaveProperty(ua);
    }
  });

  it("names only the listing shards the live count reaches", async () => {
    // 2026-12-13: 86,287 eligible listings filled shards 0-4; 5-7 were empty files that
    // robots.txt named and Search Console reported as "Missing XML tag".
    countMock.mockResolvedValue(86_287);
    const declared = ((await robots()).sitemap as string[]).filter((u) => u.includes("/listings/sitemap/"));
    expect(declared).toEqual([0, 1, 2, 3, 4].map((i) => `https://www.pureproperty.ca/listings/sitemap/${i}.xml`));
  });

  it("names every listing shard when the count says they are all needed", async () => {
    countMock.mockResolvedValue(LISTING_SITEMAP_SHARDS * 20_000);
    const declared = ((await robots()).sitemap as string[]).filter((u) => u.includes("/listings/sitemap/"));
    expect(declared).toHaveLength(LISTING_SITEMAP_SHARDS);
  });

  it("blocks only crawlers with no Ontario value, and keeps every search and AI search agent", async () => {
    const rules = (await robots()).rules as { userAgent: string | string[]; disallow?: string | string[] }[];
    const blocked = rules.find((r) => Array.isArray(r.userAgent) && r.userAgent.includes("Baiduspider"))!;
    expect(blocked.disallow).toBe("/");
    for (const ua of ["Googlebot", "bingbot", "Bingbot", "Claude-SearchBot", "Claude-User", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "ClaudeBot", "GPTBot"]) {
      expect(BLOCKED_CRAWLERS).not.toContain(ua);
    }
  });

  it("hides the cached anonymous copies from every crawler", async () => {
    const rules = (await robots()).rules as { userAgent: string | string[]; disallow?: string | string[] }[];
    for (const r of rules) {
      const d = Array.isArray(r.disallow) ? r.disallow : [r.disallow];
      expect(d.includes("/anon/") || d.includes("/")).toBe(true);
    }
  });
});
