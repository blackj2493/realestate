"use client";

/**
 * "Email me new homes under $X in {city}" — the calculator's second next step (migration 179).
 * The search link answers today; this answers every day after it. One field, no account:
 * /api/price-alerts saves it and sends the confirmation, the nightly alerts worker sends the
 * homes. The button names the result in the reader's words (city and price), never a feature.
 */
import EmailAlertForm from "@/components/alerts/EmailAlertForm";
import { track } from "@/lib/analytics/posthog";

const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;

export default function PriceAlertCapture({ city, slug, maxPrice }: { city: string; slug: string; maxPrice: number }) {
  return (
    <EmailAlertForm
      className="mt-3"
      endpoint="/api/price-alerts"
      body={{ city, maxPrice, source: "affordability" }}
      heading="Get the new ones by email"
      label={`Email me new homes under ${money(maxPrice)} in ${city}`}
      done={(email) => `Done. New homes under ${money(maxPrice)} in ${city} will come to ${email}.`}
      note="No account. One email on the days new homes come on the market. Unsubscribe from any email."
      resetKey={`${slug}:${maxPrice}`}
      onCreated={() => track("alert_created", { city: slug, kind: "price", maxPrice, source: "affordability" })}
    />
  );
}
