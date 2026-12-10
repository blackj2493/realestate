import { NextRequest, NextResponse } from "next/server";
import { getConsumer } from "@/lib/auth/requireConsumer";
import { logVowAccess } from "@/lib/audit/vowAccessLog";
import { getCurrentMortgageRate } from "@/lib/finance/getMortgageRate";
import { buildCardFacts, MAX_CARD_KEYS } from "@/lib/dashboard/cardFactsServer";
import { clientIpFrom, makeRateLimiter } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * POST /api/dashboard/card-facts  { keys: string[] }
 *
 * Monthly cost + sold-nearby band for a batch of dashboard home cards (lib/dashboard/
 * cardFacts.ts). One request per card grid, not per card.
 *
 * Gating: the monthly cost is built from public inputs (asking price, listing tax/fee,
 * Bank of Canada rate) and is returned to everyone. The sold band is a VOW aggregate, so
 * it is returned only to consumers (signed in AND Terms accepted); everyone else gets
 * `rangeLocked: true` and no band, the same soft gate as /api/property/[id]/deal-score.
 */

// A dashboard load asks once per grid; Show more and a persona switch ask again. 30/min
// per IP leaves headroom for that and stops a loop from walking the listings table.
const limiter = makeRateLimiter({ windowMs: 60_000, max: 30 });

const KEY_SHAPE = /^[A-Za-z0-9]{1,24}$/;

export async function POST(req: NextRequest) {
  const gate = limiter.check(clientIpFrom(req));
  if (!gate.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } }
    );
  }

  let keys: string[];
  try {
    const body = (await req.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw new Error("keys must be an array");
    keys = [...new Set(body.keys.filter((k): k is string => typeof k === "string" && KEY_SHAPE.test(k)))];
  } catch {
    return NextResponse.json({ error: "Body must be { keys: string[] }" }, { status: 400 });
  }
  if (keys.length > MAX_CARD_KEYS) {
    return NextResponse.json({ error: `At most ${MAX_CARD_KEYS} keys` }, { status: 400 });
  }
  if (keys.length === 0) {
    return NextResponse.json({ facts: {}, rangeLocked: false }, { headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const [{ user, isConsumer }, rate] = await Promise.all([getConsumer(), getCurrentMortgageRate()]);
    if (isConsumer && user) await logVowAccess(user.id, "dashboard:sold-range");
    const facts = await buildCardFacts(keys, { ratePct: rate.ratePct, withRange: isConsumer });
    return NextResponse.json(
      {
        facts,
        rangeLocked: !isConsumer,
        rate: { ratePct: rate.ratePct, asOf: rate.asOf, source: rate.source },
      },
      // Per-user (the band depends on the session), so never shared by a CDN.
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    console.error("[card-facts]", (e as Error)?.message ?? e);
    return NextResponse.json({ error: "Card facts unavailable" }, { status: 500 });
  }
}
