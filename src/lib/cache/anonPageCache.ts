/**
 * Anonymous page cache (2026-12-21, Vercel cost).
 *
 * WHY. The listing pages (/properties/{id}) and the address pages (/address/...) were
 * force-dynamic, because a signed-in consumer sees VOW data there. So every request was a
 * full server render, and crawlers make most of the requests: in 12 hours on 2026-12-21,
 * Claude-SearchBot 41K, Googlebot 25K, ClaudeBot 22K, of 201K. The CDN cached 0% of these
 * pages, and the renders were most of the Vercel bill (Fluid Active CPU, Provisioned
 * Memory, Fast Origin Transfer).
 *
 * WHAT. A visitor with no auth cookie gets the same public HTML as every other anonymous
 * visitor. The middleware REWRITES such a request to an ISR copy under ANON_PREFIX, which
 * renders with `anonymous: true` (no session read) and is cached by the CDN. Crawlers keep
 * full access to every page: SEO and AEO lose nothing, and the pages get faster.
 *
 * WHO STAYS DYNAMIC (this returns null):
 *   - a visitor with a Supabase auth cookie (VOW gating needs the session)
 *   - a request with a query string (?lens=, ?utm_..., anything): it can change the render
 *   - on listing pages, a visitor with the persisted lens cookie (pp_lens)
 *   - a key-less address slug (the profile ladder can redirect)
 *   - any method other than GET and HEAD
 */
import { extractListingKey } from "@/lib/listings/listingPath";

/** Path prefix of the cached copies. Direct requests to it get a 404 (isAnonCachePath). */
export const ANON_PREFIX = "/anon";

/** @supabase/ssr stores the session as sb-<project-ref>-auth-token, chunked as .0, .1, ... */
const AUTH_COOKIE_RE = /^sb-.+-auth-token(?:\.\d+)?$/;

/** Mirrors LENS_COOKIE in src/lib/personas/lensPersistence.ts (kept literal: Edge-safe). */
export const LENS_COOKIE_NAME = "pp_lens";

/** Next's internal router parameter. It does not change the render. */
const IGNORED_PARAMS = new Set(["_rsc"]);

const LISTING_RE = /^\/properties\/([A-Za-z]\d{6,9})\/?$/;
const DESCRIPTIVE_LISTING_RE = /^\/property\/[^/]+\/[^/]+\/([^/]+)\/?$/;
const ADDRESS_RE = /^\/address\/([^/]+)\/([^/]+)\/([^/]+)\/?$/;

export function hasAuthCookie(cookieNames: readonly string[]): boolean {
  return cookieNames.some((n) => AUTH_COOKIE_RE.test(n));
}

/** True for a direct request to a cached copy: the middleware answers it with a 404. */
export function isAnonCachePath(pathname: string): boolean {
  return pathname === ANON_PREFIX || pathname.startsWith(`${ANON_PREFIX}/`);
}

export interface AnonCacheRequest {
  method: string;
  pathname: string;
  /** Names of the query parameters in the request. */
  paramNames: readonly string[];
  /** Names of the cookies in the request. */
  cookieNames: readonly string[];
}

/**
 * The internal path to rewrite to, or null to keep the dynamic render.
 * Pure and Edge-safe: the middleware calls it on every page request.
 */
export function anonCacheRewrite(req: AnonCacheRequest): string | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (req.paramNames.some((p) => !IGNORED_PARAMS.has(p))) return null;
  if (hasAuthCookie(req.cookieNames)) return null;

  const hasLens = req.cookieNames.includes(LENS_COOKIE_NAME);

  const listing = LISTING_RE.exec(req.pathname);
  if (listing) return hasLens ? null : `${ANON_PREFIX}/properties/${listing[1]}`;

  const descriptive = DESCRIPTIVE_LISTING_RE.exec(req.pathname);
  if (descriptive) {
    const key = extractListingKey(descriptive[1]);
    return key && !hasLens ? `${ANON_PREFIX}/properties/${key}` : null;
  }

  const address = ADDRESS_RE.exec(req.pathname);
  if (address) {
    const [, prov, city, slug] = address;
    return extractListingKey(slug) ? `${ANON_PREFIX}/address/${prov}/${city}/${slug}` : null;
  }

  return null;
}
