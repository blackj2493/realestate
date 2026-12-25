"use client";

/**
 * This browser's push switch. "On" needs BOTH halves: the browser holds a subscription, and the
 * server has it for the signed-in account. One without the other shows as off.
 */
import { useCallback, useEffect, useState } from "react";
import { isIos } from "@/lib/pwa/installPlatform";
import { isStandaloneDisplay } from "@/lib/pwa/useInstallPrompt";
import { track } from "@/lib/analytics/posthog";
import { PUSH_PUBLIC_KEY } from "./publicKey";

/** hidden = nothing to offer. needs-install = iPhone, which allows alerts only from the Home Screen. */
export type PushState = "hidden" | "needs-install" | "blocked" | "off" | "on";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function support(): PushState | null {
  if (!PUSH_PUBLIC_KEY) return "hidden";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const iosTab = isIos(navigator.userAgent, navigator.maxTouchPoints ?? 0) && !isStandaloneDisplay();
    return iosTab ? "needs-install" : "hidden";
  }
  return Notification.permission === "denied" ? "blocked" : null;
}

async function readState(): Promise<PushState> {
  const s = support();
  if (s) return s;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg || !(await reg.pushManager.getSubscription())) return "off";
  const res = await fetch("/api/push", { cache: "no-store" });
  return res.ok && ((await res.json()) as { on?: boolean }).on ? "on" : "off";
}

export function usePush(signedIn: boolean) {
  const [state, setState] = useState<PushState>("hidden");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    readState().then((s) => alive && setState(s)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const run = useCallback(async (fn: () => Promise<PushState>) => {
    setBusy(true);
    setError(null);
    try {
      setState(await fn());
    } catch (e) {
      setError(e instanceof Error && e.name === "Error" ? e.message : "Could not change alerts on this device. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  const turnOn = useCallback(
    () =>
      run(async () => {
        // First await on purpose: Safari shows the question only straight after the tap.
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
        const reg = await navigator.serviceWorker.ready;
        // A subscription made with an old key cannot be reused, so always start clean.
        await (await reg.pushManager.getSubscription())?.unsubscribe();
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(PUSH_PUBLIC_KEY),
        });
        const res = await fetch("/api/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sub),
        });
        if (!res.ok) {
          await sub.unsubscribe().catch(() => {});
          const json = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(json?.error || "Something went wrong. Try again.");
        }
        track("push_alerts_on", { standalone: isStandaloneDisplay() });
        return "on";
      }),
    [run]
  );

  const turnOff = useCallback(
    () =>
      run(async () => {
        const res = await fetch("/api/push", { method: "DELETE" });
        if (!res.ok) throw new Error("Something went wrong. Try again.");
        const reg = await navigator.serviceWorker.getRegistration();
        await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
        track("push_alerts_off");
        return "off";
      }),
    [run]
  );

  return { state: signedIn ? state : ("hidden" as const), busy, error, turnOn, turnOff };
}
