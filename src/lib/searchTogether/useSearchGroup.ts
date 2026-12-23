"use client";

/** The signed-in reader's search group. Reloads when the tab comes back, so a partner's new save shows up. */
import { useCallback, useEffect, useState } from "react";
import type { SearchGroupResponse } from "./model";

const EMPTY: SearchGroupResponse = { group: null, homes: [] };

export function useSearchGroup(signedIn: boolean) {
  const [data, setData] = useState<SearchGroupResponse>(EMPTY);
  const [ready, setReady] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/search-group", { cache: "no-store" });
      if (!res.ok) return;
      setData((await res.json()) as SearchGroupResponse);
      setReady(true);
    } catch {
      /* keep the last good copy */
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    void reload();
    const onShow = () => document.visibilityState === "visible" && void reload();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [signedIn, reload]);

  const invite = useCallback(async (name: string) => {
    const res = await fetch("/api/search-group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error || "Something went wrong. Try again.");
    setData(json as SearchGroupResponse);
  }, []);

  const leave = useCallback(async () => {
    const res = await fetch("/api/search-group", { method: "DELETE" });
    if (!res.ok) throw new Error("Something went wrong. Try again.");
    setData(EMPTY);
  }, []);

  // Signed out = nothing to show, whatever an earlier session loaded.
  return signedIn ? { ...data, ready, invite, leave } : { ...EMPTY, ready: false, invite, leave };
}
