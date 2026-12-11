"use client";

/**
 * useActionFeed — assembles the "what changed since you last visited" feed from
 * three deterministic sources (§4: no LLM):
 *   1. watchlist listings that went off-market  (most urgent)
 *   2. watchlist listings that dropped in price
 *   3. watchlist listings going stale
 *   4. NEW listings in the user's regions since last visit, narrowed by the active
 *      persona's lead-board filter ("new AND relevant to how this user invests")
 *
 * Saved-home rows are EVENTS, shown on the visit that first saw them and not again
 * (lib/dashboard/feedEvents): the watchlist below holds the standing state.
 *
 * Watchlist signals reuse useWatchlistSnapshot() (no new diff logic). New listings
 * reuse fetchNewSinceVisit(). Items are normalized to one shape, de-duplicated to one
 * row per listing (lib/dashboard/today), and sorted by
 * urgency, then by magnitude/recency within each tier.
 */

import { useEffect, useMemo, useState } from "react";
import { formatPrice } from "@/lib/utils";
import { useWatchlistSnapshot } from "@/lib/watchlist/useWatchlistSnapshot";
import { fetchNewSinceVisit } from "@/lib/dashboard/queries";
import { regionArea } from "@/lib/dashboard/area";
import { BOARDS } from "@/lib/dashboard/boards";
import { PERSONA_DASHBOARD } from "@/lib/dashboard/personaDashboard";
import type { PersonaType } from "@/lib/personas/personaConfig";
import type { MarketActivityLens } from "@/lib/dashboard/config";
import { countNewListings, dedupeByListing, type TodayCounts } from "@/lib/dashboard/today";
import { freshEvents, type SeenEvents } from "@/lib/dashboard/feedEvents";

export type FeedKind =
  | "WATCH_SOLD"
  | "WATCH_LEASED"
  | "WATCH_RELISTED"
  | "WATCH_OFF_MARKET"
  | "WATCH_PRICE_DROP"
  | "WATCH_STALE"
  | "NEW_LISTING";

export interface FeedItem {
  kind: FeedKind;
  priority: number; // 1 = most urgent
  rank: number; // within-tier sort (desc): |Δ| or EntryTimestamp
  listingKey: string;
  address: string;
  city?: string | null;
  thumb?: string | null;
  price?: number | null;
  brokerage?: string | null; // TRREB §VOW/IDX — brokerage shown on every listing
  headline: string;
  chipText: string;
  // No colour here on purpose: ActionFeedItem maps `kind` → StatusTone and the
  // hues live in ONE table (daylight/primitives STATUS_TONE). A second palette
  // here drifted out of sync and re-collided stale with sold.
}

/** "terminated" → "Terminated". */
function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The active persona's lead-board filter clause — defines "relevant" new listings. */
function personaLeadFilter(persona: PersonaType): string | undefined {
  const leadId = PERSONA_DASHBOARD[persona].featuredBoards[0];
  return leadId ? BOARDS[leadId]?.rawFilterBy : undefined;
}

/** Rows fetched per market. The headline count comes from the engine's total, not this. */
const NEW_PAGE = 10;

export interface ActionFeedResult {
  /** One row per listing, most urgent first. */
  items: FeedItem[];
  loading: boolean;
  /** Every market's new-listings query failed (saved-home rows may still be present). */
  error: boolean;
  retry: () => void;
  counts: TodayCounts;
}

export function useActionFeed({
  regions,
  lens,
  persona,
  sinceMs,
  seen,
  visitStart,
  onSeen,
  maxItems = 50,
}: {
  regions: string[];
  lens: MarketActivityLens;
  persona: PersonaType;
  sinceMs: number | null;
  /** Stored saved-home events (config.seenEvents). undefined = never tracked yet. */
  seen: SeenEvents | undefined;
  /** This visit's start (epoch ms): events first seen now carry it. */
  visitStart: number;
  /** Store the updated record. Omitted (signed out): nothing is stored, nothing is shown. */
  onSeen?: (next: SeenEvents) => void;
  maxItems?: number;
}): ActionFeedResult {
  const { changes, loading: watchLoading, settled } = useWatchlistSnapshot();

  const [newItems, setNewItems] = useState<FeedItem[]>([]);
  const [newLoading, setNewLoading] = useState(false);
  const [newError, setNewError] = useState(false);
  const [pages, setPages] = useState<{ returned: number; found: number; pageSize: number }[]>([]);
  const [attempt, setAttempt] = useState(0);

  // Keys already on the watchlist — never duplicate them as "new". A relisted item's
  // NEW MLS# is itself an active listing, so fold it in too or it shows up twice
  // (once as "Relisted", once as "New in your market").
  const watchKeys = useMemo(() => {
    const s = new Set<string>();
    for (const c of changes) {
      s.add(c.item.listing_key);
      if (c.disposition?.kind === "relisted") s.add(c.disposition.newKey);
    }
    return s;
  }, [changes]);

  const regionsKey = regions.join("|");
  useEffect(() => {
    if (sinceMs == null || regions.length === 0) {
      setNewItems([]);
      setPages([]);
      setNewError(false);
      return;
    }
    let alive = true;
    setNewLoading(true);
    const extraFilter = personaLeadFilter(persona);
    Promise.allSettled(
      regions.map((r) =>
        fetchNewSinceVisit(regionArea(r), lens, sinceMs, { extraFilter, limit: NEW_PAGE })
      )
    )
      .then((results) => {
        if (!alive) return;
        const ok = results.flatMap((res) => (res.status === "fulfilled" ? [res.value] : []));
        // Partial failure still shows what loaded; only a total failure is an error state.
        setNewError(ok.length === 0);
        setPages(ok.map((p) => ({ returned: p.listings.length, found: p.totalFound, pageSize: p.pageSize })));
        const docs = ok.flatMap((p) => p.listings);
        const items: FeedItem[] = docs
          .filter((d) => !watchKeys.has(d.id))
          .map((d) => ({
            kind: "NEW_LISTING" as const,
            priority: 4,
            rank: d.EntryTimestamp ?? 0,
            listingKey: d.id,
            address: d.UnparsedAddress ?? "New listing",
            city: d.City,
            thumb: d.thumbnailUrl ?? d.primaryImageUrl ?? null,
            price: d.ListPrice ?? null,
            brokerage: d.ListOfficeName ?? null,
            headline: "New in your market",
            chipText: "New",
          }));
        setNewItems(items);
      })
      .finally(() => alive && setNewLoading(false));
    return () => {
      alive = false;
    };
    // watchKeys folded in via regionsKey/sinceMs; re-running on every key change
    // would thrash, so we read the latest set inside the effect closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionsKey, sinceMs, persona, lens, attempt]);

  // Every saved-home event, keyed (see feedEvents). A home whose disposition is still
  // unknown has no event yet: "left the market" is not news until we know what happened.
  const events = useMemo(() => {
    const watch: (FeedItem & { eventKey: string })[] = [];
    for (const c of changes) {
      const base = {
        listingKey: c.item.listing_key,
        address: c.item.address ?? c.current?.UnparsedAddress ?? "Saved property",
        city: c.item.city,
        thumb: c.item.thumb ?? c.current?.thumbnailUrl ?? null,
        price: c.current?.ListPrice ?? c.item.list_price ?? null,
        // TRREB §6.3(c). An off-market card has no live doc; its brokerage comes from the
        // disposition (sold record, vault or relist), the same source the saved-homes grid
        // uses. Before 2026-12-10 this read only the live doc, so every sold card in the
        // feed showed "Brokerage unavailable".
        brokerage: c.current?.ListOfficeName ?? c.disposition?.brokerage ?? null,
      };
      if (c.offMarket) {
        const disp = c.disposition;
        if (disp?.kind === "relisted") {
          // Point the card at the NEW active listing (new MLS#, current ask).
          watch.push({
            ...base,
            eventKey: `${c.item.listing_key}|relisted|${disp.newKey}`,
            listingKey: disp.newKey,
            address: disp.newAddress ?? base.address,
            price: disp.newPrice ?? base.price,
            kind: "WATCH_RELISTED",
            priority: 1,
            rank: 0,
            headline: "Relisted under a new MLS #",
            chipText: "Relisted",
          });
        } else if (disp?.kind === "sold" || disp?.kind === "leased") {
          const sold = disp.kind === "sold";
          watch.push({
            ...base,
            eventKey: `${c.item.listing_key}|${disp.kind}`,
            kind: sold ? "WATCH_SOLD" : "WATCH_LEASED",
            priority: 1,
            rank: 0,
            headline: sold ? "Sold since you saved it" : "Leased since you saved it",
            chipText: sold ? "Sold" : "Leased",
          });
        } else if (disp?.kind === "off-market") {
          // Terminated/Expired/Suspended, or an unexplained vanish.
          const reason = disp.reason;
          watch.push({
            ...base,
            eventKey: `${c.item.listing_key}|off|${reason}`,
            kind: "WATCH_OFF_MARKET",
            priority: 1,
            rank: 0,
            headline:
              reason !== "gone"
                ? `Off-market · ${titleCase(reason)} since you saved it`
                : "Left the market since you saved it",
            chipText: "Off-market",
          });
        }
      } else if (c.priceDeltaSinceSave != null && c.priceDeltaSinceSave < 0) {
        const drop = Math.abs(c.priceDeltaSinceSave);
        watch.push({
          ...base,
          eventKey: `${c.item.listing_key}|drop|${base.price ?? ""}`,
          kind: "WATCH_PRICE_DROP",
          priority: 2,
          rank: drop,
          headline: `Dropped ${formatPrice(drop)} since you saved it`,
          chipText: `▼ ${formatPrice(drop)}`,
        });
      } else if (c.isStale) {
        watch.push({
          ...base,
          eventKey: `${c.item.listing_key}|stale`,
          kind: "WATCH_STALE",
          priority: 3,
          rank: c.trueDom ?? 0,
          headline: c.trueDom ? `Going stale · ${c.trueDom} days on market` : "Going stale",
          chipText: "Stale",
        });
      }
    }
    return watch;
  }, [changes]);

  const eventKeys = useMemo(() => events.map((e) => e.eventKey).sort(), [events]);
  const record = useMemo(
    () => (onSeen ? freshEvents(eventKeys, seen, visitStart) : null),
    [eventKeys, seen, visitStart, onSeen]
  );

  // Store newly seen events once the watchlist is fully resolved: before that, `changes`
  // is partial and would drop keys for homes still loading.
  useEffect(() => {
    if (settled && record?.changed && onSeen) onSeen(record.next);
  }, [settled, record, onSeen]);

  const items = useMemo(() => {
    // Until settled, a partial watchlist would show events that are not new; show none.
    const watch: FeedItem[] = settled && record ? events.filter((e) => record.fresh.has(e.eventKey)) : [];

    // Saved homes win: a key on the watchlist is never also shown as "new" (the effect
    // filters most, and this catches a watchlist that loaded after the fetch landed).
    // Every saved key counts here, not just this visit's events: an old sale on the
    // watchlist is still not "new in your market".
    const fresh = dedupeByListing(newItems.filter((n) => !watchKeys.has(n.listingKey)));
    return {
      all: dedupeByListing([...watch, ...fresh]).sort((a, b) => (a.priority - b.priority) || (b.rank - a.rank)),
      updates: dedupeByListing(watch).length,
      freshShown: fresh.length,
    };
  }, [events, record, settled, newItems, watchKeys]);

  const newCount = countNewListings(pages, items.freshShown);
  return {
    items: items.all.slice(0, maxItems),
    loading: watchLoading || newLoading || (!!onSeen && !settled),
    error: newError,
    retry: () => setAttempt((n) => n + 1),
    counts: { updates: items.updates, newListings: newCount.count, newIsFloor: newCount.isFloor },
  };
}
