"use client";

/**
 * useBudget() — the signed-in user's budget profile, shared by the dashboard budget card and
 * every saved-home card (CardFacts), from /api/dashboard/budget.
 *
 * One module store, one GET per page load: the cards and the budget card read the same
 * snapshot, so a save updates every "Fits your budget" line at once with no refetch.
 * Held in memory only, never localStorage: the figures include household income (see
 * migration 184).
 *
 * status: idle → loading → ready | unavailable (signed out, table missing, network failure).
 * `unavailable` hides every budget surface; it is retried on the next page load, never in a loop.
 */

import { useEffect, useSyncExternalStore } from "react";
import type { Budget } from "./budget";
import type { SignupGoal } from "@/lib/auth/signupIntent";

export interface BudgetState {
  status: "idle" | "loading" | "ready" | "unavailable";
  budget: Budget | null;
  goal: SignupGoal | null;
  /** Today's 5-year fixed rate, percent. */
  ratePct: number | null;
}

const IDLE: BudgetState = { status: "idle", budget: null, goal: null, ratePct: null };

let state: BudgetState = IDLE;
const listeners = new Set<() => void>();

function set(next: Partial<BudgetState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const snapshot = () => state;
const serverSnapshot = () => IDLE;

async function load() {
  if (state.status !== "idle") return;
  set({ status: "loading" });
  try {
    const res = await fetch("/api/dashboard/budget", { cache: "no-store" });
    if (!res.ok) return set({ status: "unavailable" });
    const j = (await res.json()) as {
      budget?: Budget | null;
      goal?: SignupGoal | null;
      rate?: { ratePct?: number };
    };
    const ratePct = typeof j.rate?.ratePct === "number" && j.rate.ratePct > 0 ? j.rate.ratePct : null;
    // No rate, no maths: hide rather than show figures built on a missing input.
    if (ratePct == null) return set({ status: "unavailable" });
    set({ status: "ready", budget: j.budget ?? null, goal: j.goal ?? null, ratePct });
  } catch {
    set({ status: "unavailable" });
  }
}

/** Save the budget. Resolves to an error message, or null on success. */
export async function saveBudget(budget: Budget): Promise<string | null> {
  try {
    const res = await fetch("/api/dashboard/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ budget }),
    });
    const j = (await res.json().catch(() => ({}))) as { budget?: Budget; error?: string };
    if (!res.ok || !j.budget) return j.error ?? "Could not save your budget. Try again.";
    set({ budget: j.budget });
    return null;
  } catch {
    return "Could not save your budget. Check your connection and try again.";
  }
}

/** Delete the budget. Resolves to an error message, or null on success. */
export async function clearBudget(): Promise<string | null> {
  try {
    const res = await fetch("/api/dashboard/budget", { method: "DELETE" });
    if (!res.ok) return "Could not clear your budget. Try again.";
    set({ budget: null });
    return null;
  } catch {
    return "Could not clear your budget. Check your connection and try again.";
  }
}

/**
 * The shared budget state. `enabled: false` (signed out) never fetches and reads as
 * unavailable, so no budget surface renders for a visitor.
 */
export function useBudget(enabled = true): BudgetState {
  const s = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled]);
  return enabled ? s : { ...IDLE, status: "unavailable" };
}
