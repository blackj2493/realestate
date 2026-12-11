"use client";

/**
 * TodayBrief — the top of the dashboard: what changed since the user's last visit, counted
 * first, then listed. It replaces the old ActionFeed band, which rendered NOTHING when the
 * feed was empty or still loading — so a returning user with a quiet week saw the page start
 * at the watchlist and could not tell "nothing happened" from "it is still loading" or "it
 * broke". Every state now has a visible answer:
 *
 *   loading  → skeleton rows (same height as real rows, so nothing jumps)
 *   items    → headline count + the first rows, the rest behind Show more
 *   empty    → "No changes since Monday" and one next step
 *   error    → what failed and a Retry (saved-home rows still show if they loaded)
 *
 * Rows come from useActionFeed (deterministic, §4: no LLM), one per listing.
 */

import type { SeenEvents } from "@/lib/dashboard/feedEvents";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Plus, RotateCw } from "lucide-react";
import { useActionFeed } from "./useActionFeed";
import ActionFeedItem from "./ActionFeedItem";
import ShowMoreButton from "@/components/dashboard/ShowMoreButton";
import { Panel } from "@/components/daylight/primitives";
import { todayDateline, todayHeadline, todaySummary, type TodayMode } from "@/lib/dashboard/today";
import { track } from "@/lib/analytics/posthog";
import type { MarketActivityLens } from "@/lib/dashboard/config";
import type { PersonaType } from "@/lib/personas/personaConfig";

/** Rows shown before Show more. Five keeps the brief inside one phone screen. */
const LIMIT = 5;

export default function TodayBrief({
  regions,
  lens,
  persona,
  sinceMs,
  seen,
  visitStart,
  onSeen,
  mode,
  onAddMarkets,
}: {
  regions: string[];
  lens: MarketActivityLens;
  persona: PersonaType;
  /** Cutoff for "new". null until the dashboard has read the last visit. */
  sinceMs: number | null;
  /** Saved-home events already shown (config.seenEvents); see lib/dashboard/feedEvents. */
  seen: SeenEvents | undefined;
  visitStart: number;
  /** Stores newly seen events. Omitted when signed out. */
  onSeen?: (next: SeenEvents) => void;
  mode: TodayMode;
  /** Opens the market picker (signed out: the page routes this to sign-up). */
  onAddMarkets: () => void;
}) {
  const { items, loading, error, retry, counts } = useActionFeed({ regions, lens, persona, sinceMs, seen, visitStart, onSeen });
  const [expanded, setExpanded] = useState(false);
  // One clock read per mount: the dateline and "since Monday" must agree with each other.
  const [nowMs] = useState(() => Date.now());

  const settled = sinceMs !== null && !loading;
  const noMarkets = regions.length === 0;
  const state: "loading" | "items" | "empty" | "error" | "no_markets" =
    !settled && items.length === 0
      ? "loading"
      : items.length > 0
        ? "items"
        : error
          ? "error"
          : noMarkets
            ? "no_markets"
            : "empty";

  // Fire once per load, after the brief settles, so retention reads off a real outcome.
  const viewed = useRef(false);
  useEffect(() => {
    if (!settled || viewed.current || state === "loading") return;
    viewed.current = true;
    track("dashboard_today_viewed", {
      mode: mode.kind,
      updates: counts.updates,
      newListings: counts.newListings,
      state,
    });
  }, [settled, state, mode.kind, counts.updates, counts.newListings]);

  const headline = state === "loading" ? "Checking what changed…" : todayHeadline(mode, counts, nowMs);
  const summary = state === "items" ? todaySummary(counts) : "";
  const visible = expanded ? items : items.slice(0, LIMIT);

  return (
    <section
      data-tour="dashboard-action-feed"
      aria-labelledby="today-heading"
      aria-busy={state === "loading"}
      className="space-y-3"
    >
      <div>
        <p className="terminal-font text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {todayDateline(nowMs)}
        </p>
        <h1 id="today-heading" className="mt-1 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {headline}
        </h1>
        {summary && <p className="mt-0.5 text-sm text-muted-foreground">{summary}</p>}
      </div>

      {state === "loading" && (
        <Panel>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-border/60 px-3 py-2 last:border-b-0">
              <div className="h-14 w-20 shrink-0 animate-pulse bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-1/3 animate-pulse bg-muted" />
                <div className="h-3 w-2/3 animate-pulse bg-muted" />
              </div>
            </div>
          ))}
        </Panel>
      )}

      {state === "items" && (
        <>
          <Panel>
            {visible.map((item, i) => (
              <ActionFeedItem
                key={`${item.kind}:${item.listingKey}`}
                item={item}
                onOpen={() => track("dashboard_today_item_clicked", { kind: item.kind, position: i })}
              />
            ))}
          </Panel>
          {/* Saved-home rows loaded but the market query failed: say so, don't pretend
              the markets were quiet. */}
          {error && <FeedError onRetry={retry} compact />}
          {items.length > LIMIT && (
            <ShowMoreButton
              expanded={expanded}
              hiddenCount={items.length - LIMIT}
              onToggle={() => {
                if (!expanded) track("dashboard_today_expanded", { hidden: items.length - LIMIT });
                setExpanded((v) => !v);
              }}
            />
          )}
        </>
      )}

      {state === "error" && <FeedError onRetry={retry} />}

      {state === "no_markets" && (
        <Panel className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <p className="flex-1 text-sm text-muted-foreground">
            Add a market or save a home. New listings, price drops and sales will show here each day.
          </p>
          <button
            type="button"
            onClick={onAddMarkets}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 bg-cyan-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-cyan-700 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
          >
            <Plus className="h-4 w-4" /> Add a market
          </button>
        </Panel>
      )}

      {state === "empty" && (
        <Panel className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <p className="flex-1 text-sm text-muted-foreground">
            Your saved homes and markets are quiet. We check them every day, and changes show here.
          </p>
          <Link
            href="/properties"
            className="inline-flex min-h-[44px] items-center justify-center border border-border px-4 text-sm font-semibold text-foreground transition-colors hover:border-cyan-600/50 hover:text-cyan-700 dark:hover:text-cyan-300"
          >
            Browse homes
          </Link>
        </Panel>
      )}
    </section>
  );
}

function FeedError({ onRetry, compact = false }: { onRetry: () => void; compact?: boolean }) {
  return (
    <div
      role="status"
      className={
        compact
          ? "flex items-center gap-2 text-xs text-muted-foreground"
          : "flex flex-col gap-3 border border-border bg-card p-4 sm:flex-row sm:items-center"
      }
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <p className={compact ? "flex-1" : "flex-1 text-sm text-muted-foreground"}>
        New listings in your markets could not load.
      </p>
      <button
        type="button"
        onClick={() => {
          track("dashboard_today_retry", {});
          onRetry();
        }}
        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-3 text-sm font-semibold text-cyan-700 hover:underline dark:text-cyan-300"
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" /> Retry
      </button>
    </div>
  );
}
