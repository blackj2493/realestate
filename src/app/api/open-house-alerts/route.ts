import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { makeRateLimiter, clientIpFrom } from "@/lib/rateLimit";
import { SENDERS } from "@/lib/alerts/senders";
import { sendTransactionalEmail } from "@/lib/alerts/sendEmail";
import { unsubscribeUrl } from "@/lib/alerts/unsubscribe";
import { SITE } from "@/lib/alerts/emailShell";
import { parseOpenHouseAlert } from "@/lib/alerts/openHouseAlert";
import { renderOpenHouseAlertConfirmation } from "@/lib/alerts/openHouseAlertEmail";
import { recordActivation } from "@/lib/analytics/activation";

export const dynamic = "force-dynamic";

/**
 * "Email me {city} open houses every Thursday" sign-up (migration 180). Anonymous on purpose,
 * like /api/price-alerts: one field, no account. Rows land in `open_house_alerts` (RLS: service
 * only). A repeat sign-up re-activates the row: an explicit request after an unsubscribe is
 * fresh consent (same rule as /api/address-watches).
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

    const parsed = parseOpenHouseAlert(await req.json());
    if ("error" in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    const { email, slug, city, source } = parsed;

    const supabase = getServiceRoleClient();
    const { error } = await supabase.from("open_house_alerts").upsert(
      { email, city_slug: slug, city, source, status: "active", updated_at: new Date().toISOString() },
      { onConflict: "email,city_slug" },
    );
    if (error) {
      console.error("[open-house-alerts] upsert failed:", error.message);
      return NextResponse.json({ success: false, error: "Could not save your alert" }, { status: 500 });
    }

    await recordActivation({ kind: "enable_alert", email, context: { scope: "open_houses", city: slug, source } });

    // Best effort: the row is the alert; a failed confirmation must not 500.
    const uUrl = unsubscribeUrl(email, SITE);
    const { subject, html, text } = renderOpenHouseAlertConfirmation({ city, slug, unsubscribeUrl: uUrl });
    await sendTransactionalEmail({
      kind: "confirmation:open-house-alerts",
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
    console.error("[open-house-alerts]", e);
    return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  }
}
