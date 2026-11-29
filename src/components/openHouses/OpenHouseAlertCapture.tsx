"use client";

/**
 * "Email me {city} open houses every Thursday" on /open-houses/{city} (migration 180). The page
 * answers this week; this brings the reader back every week. One field, no account:
 * /api/open-house-alerts saves it, the nightly alerts worker sends it on Thursday.
 */
import EmailAlertForm from "@/components/alerts/EmailAlertForm";
import { track } from "@/lib/analytics/posthog";

export default function OpenHouseAlertCapture({ city, slug }: { city: string; slug: string }) {
  return (
    <EmailAlertForm
      endpoint="/api/open-house-alerts"
      body={{ city: slug, source: "open_houses" }}
      heading="Plan next weekend's visits"
      label={`Email me ${city} open houses every Thursday`}
      done={(email) => `Done. ${city} open houses will come to ${email} every Thursday.`}
      note="No account. The open houses from Thursday to Sunday, with the times. Unsubscribe from any email."
      resetKey={slug}
      onCreated={() => track("alert_created", { city: slug, kind: "open_houses", source: "open_houses" })}
    />
  );
}
