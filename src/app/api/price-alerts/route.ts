import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { makeRateLimiter, clientIpFrom } from "@/lib/rateLimit";
import { SENDERS } from "@/lib/alerts/senders";
import { sendTransactionalEmail } from "@/lib/alerts/sendEmail";
import { unsubscribeUrl } from "@/lib/alerts/unsubscribe";
import { SITE } from "@/lib/alerts/emailShell";
import { parsePriceAlert } from "@/lib/alerts/priceAlert";
import { renderPriceAlertConfirmation } from "@/lib/alerts/priceAlertEmail";
import { recordActivation } from "@/lib/analytics/activation";

export const dynamic = "force-dynamic";

/**
 * "Email me new homes under $X in {city}" sign-up (migration 179). Anonymous on purpose, like
 * /api/listing-alerts: one field, no account. Rows land in `price_alerts` (RLS: service only).
 * Abuse is contained by validation (a known city, a sane price) and the per-IP cap.
 *
 * One alert per (email, city). A repeat sign-up replaces the price and re-activates the row:
 * an explicit request after an unsubscribe is fresh consent (same rule as /api/address-watches).
 * The watermark is reset so the worker seeds it again and never mails a backlog.
 */
const limiter = makeRateLimiter({ windowMs: 60_000, max: 5 });

export async function POST(req: NextRequest) {
  try {
    const rl = limiter.check(clientIpFrom(req));
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }

    const parsed = parsePriceAlert(await req.json());
    if ("error" in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    const { email, city, maxPrice, source } = parsed;

    const supabase = getServiceRoleClient();
    const { error } = await supabase.from("price_alerts").upsert(
      {
        email,
        city,
        max_price: maxPrice,
        source,
        status: "active",
        last_notified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "email,city" },
    );
    if (error) {
      console.error("[price-alerts] upsert failed:", error.message);
      return NextResponse.json({ success: false, error: "Could not save your alert" }, { status: 500 });
    }

    await recordActivation({
      kind: "enable_alert",
      email,
      context: { scope: "price", city, max_price: maxPrice, source },
    });

    // Best effort: the row is the alert; a failed confirmation must not 500.
    const uUrl = unsubscribeUrl(email, SITE);
    const { subject, html, text } = renderPriceAlertConfirmation({ city, maxPrice, unsubscribeUrl: uUrl });
    await sendTransactionalEmail({
      kind: "confirmation:price-alerts",
      from: SENDERS.confirmation.from,
      replyTo: SENDERS.confirmation.replyTo,
      to: email,
      subject,
      html,
      text,
      headers: {
        "List-Unsubscribe": `<${uUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[price-alerts]", e);
    return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  }
}
