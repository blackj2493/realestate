"use client";

/**
 * useCardFacts(keys) — monthly cost + sold-nearby band for a grid of home cards, from
 * POST /api/dashboard/card-facts.
 *
 * One request per grid, never per card. Results live in a module cache for the session,
 * so Show more, a re-render or a second grid with an overlapping key only asks for keys it
 * has not seen. A failed request leaves those keys unknown (cards show nothing extra) and
 * is retried on the next mount, never in a loop.
 */

import { useEffect, useMemo, useState } from "react";
import type { CardFacts } from "./cardFactsServer";

const cache = new Map<string, CardFacts | null>();
let rangeLocked = false;

const MAX_PER_REQUEST = 60;

export interface CardFactsState {
  facts: Record<string, CardFacts | null | undefined>;
  /** The viewer may not see sold bands (not a consumer). */
  rangeLocked: boolean;
  loading: boolean;
}

async function fetchFacts(keys: string[], signal: AbortSignal): Promise<void> {
  for (let i = 0; i < keys.length; i += MAX_PER_REQUEST) {
    const chunk = keys.slice(i, i + MAX_PER_REQUEST);
    const res = await fetch("/api/dashboard/card-facts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: chunk }),
      signal,
    });
    if (!res.ok) throw new Error(`card-facts ${res.status}`);
    const json = (await res.json()) as { facts?: Record<string, CardFacts>; rangeLocked?: boolean };
    rangeLocked = json.rangeLocked === true;
    // A key the server did not return (unknown listing) is cached as null, so it is not
    // asked for again on every render.
    for (const k of chunk) cache.set(k, json.facts?.[k] ?? null);
  }
}

export function useCardFacts(keys: string[]): CardFactsState {
  const keySig = useMemo(() => [...new Set(keys.filter(Boolean))].sort().join(","), [keys]);
  // The key set whose request has finished (ok or failed). Loading is derived from it, so
  // no state is set synchronously inside the effect.
  const [settledSig, setSettledSig] = useState("");

  useEffect(() => {
    const missing = keySig ? keySig.split(",").filter((k) => !cache.has(k)) : [];
    if (missing.length === 0) return;
    const ctrl = new AbortController();
    fetchFacts(missing, ctrl.signal)
      .catch((e) => {
        if ((e as Error)?.name !== "AbortError") console.warn("[useCardFacts]", (e as Error)?.message ?? e);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setSettledSig(keySig);
      });
    return () => ctrl.abort();
  }, [keySig]);

  const facts: CardFactsState["facts"] = {};
  let missing = false;
  if (keySig) {
    for (const k of keySig.split(",")) {
      facts[k] = cache.get(k);
      if (!cache.has(k)) missing = true;
    }
  }
  return { facts, rangeLocked, loading: missing && settledSig !== keySig };
}
