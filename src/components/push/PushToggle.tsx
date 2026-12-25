"use client";

/** Turn saved-home alerts on or off for this phone or computer (lib/push/usePush). */
import { BellRing } from "lucide-react";
import { usePush } from "@/lib/push/usePush";
import { useInstallPrompt } from "@/lib/pwa/useInstallPrompt";

const BTN =
  "inline-flex min-h-[44px] items-center justify-center border border-cyan-600/50 bg-cyan-600/10 px-4 text-sm font-medium text-cyan-700 hover:bg-cyan-600/20 disabled:opacity-60 dark:border-cyan-500/50 dark:text-cyan-200";

const TEXT = {
  "needs-install": "Get price drops on this iPhone or iPad. Add PureProperty to your Home Screen first, then open it from there.",
  blocked: "Alerts are blocked for PureProperty in this browser. Allow notifications in its settings, then reload this page.",
  off: "Get an alert on this device when a home you saved drops its price, sells or comes back.",
  on: "Alerts are on for this device. When a saved home changes, you get one message that morning.",
} as const;

export default function PushToggle({ signedIn }: { signedIn: boolean }) {
  const { state, busy, error, turnOn, turnOff } = usePush(signedIn);
  const openStepsSheet = useInstallPrompt((s) => s.openStepsSheet);
  if (state === "hidden") return null;
  return (
    <div className="border border-border bg-card/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 flex-1 basis-60 items-start gap-2 text-sm">
          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
          <span>{TEXT[state]}</span>
        </p>
        {state === "needs-install" && (
          <button type="button" onClick={() => openStepsSheet("ios", "push")} className={BTN}>Show me how</button>
        )}
        {state === "off" && (
          <button type="button" disabled={busy} onClick={turnOn} className={BTN}>{busy ? "Turning on…" : "Turn on alerts"}</button>
        )}
        {state === "on" && (
          <button type="button" disabled={busy} onClick={turnOff} className="min-h-[44px] text-sm text-muted-foreground underline hover:text-foreground disabled:opacity-60">
            Turn off
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}
