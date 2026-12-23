"use client";

/**
 * The dashboard's "search together" block, under the Watchlist (migration 187).
 *
 *   signed out / not loaded   nothing
 *   no group                  one line and an Invite button
 *   invite open               the link, to copy or send
 *   group                     "Saved by Alex": their homes the reader has not saved, for sale now
 *
 * Each person keeps their own watchlist; saving a home here adds it to the reader's own.
 * Homes no longer in the active index are counted, not shown: their sold facts belong to the
 * VOW surfaces. Every card carries the listing brokerage (TRREB §6.3(c)).
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Copy, Share2, Users } from "lucide-react";
import { formatPrice } from "@/lib/utils";
import { searchListings, type ListingDocument } from "@/lib/typesense/client";
import { ListingThumbnail } from "@/components/listing/ListingThumbnail";
import WatchButton from "@/components/watchlist/WatchButton";
import ShowMoreButton from "@/components/dashboard/ShowMoreButton";
import { useWatchlistStore } from "@/lib/watchlist/useWatchlist";
import { track } from "@/lib/analytics/posthog";
import { MAX_PEOPLE, NAME_MAX, nameList } from "@/lib/searchTogether/model";
import type { useSearchGroup } from "@/lib/searchTogether/useSearchGroup";

const LIMIT = 6;
const KEY_RE = /^[A-Za-z]\d{5,10}$/;
const BTN =
  "inline-flex min-h-[44px] items-center justify-center gap-2 border border-cyan-600/50 bg-cyan-600/10 px-4 text-sm font-medium text-cyan-700 hover:bg-cyan-600/20 disabled:opacity-60 dark:border-cyan-500/50 dark:text-cyan-200";

/** Live docs for the partner's homes. null = still loading (or the search failed). */
function useLiveDocs(keys: string[]) {
  const sig = [...keys].filter((k) => KEY_RE.test(k)).sort().join(",");
  const [state, setState] = useState<{ sig: string; docs: Record<string, ListingDocument> } | null>(null);
  useEffect(() => {
    if (!sig) return;
    let alive = true;
    searchListings({ query: "*", rawFilterBy: `id:[${sig}]`, perPage: 100 })
      .then((r) => alive && setState({ sig, docs: Object.fromEntries(r.listings.map((d) => [d.id, d])) }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sig]);
  return !sig ? {} : (state?.docs ?? null);
}

function InviteLink({ path, onNew }: { path: string; onNew: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window === "undefined" ? path : `${window.location.origin}${path}`;
  const text = "Search for a home with me on PureProperty. We each see the homes the other saves.";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked: the link is selectable */
    }
  };
  const send = async () => {
    if (typeof navigator.share !== "function") return copy();
    try {
      await navigator.share({ title: "Search for a home together", text, url });
    } catch {
      /* closed the share sheet */
    }
  };
  return (
    <div className="mt-3">
      <p className="select-all break-all border border-border bg-background px-3 py-2 text-sm">{url}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={send} className={BTN}><Share2 className="h-4 w-4" aria-hidden="true" />Send the link</button>
        <button type="button" onClick={copy} className={BTN}>
          {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Works for one person, for 7 days.{" "}
        <button type="button" onClick={onNew} className="underline hover:text-foreground">Make a new link</button> to cancel this one.
      </p>
    </div>
  );
}

export default function SearchTogether({ state }: { state: ReturnType<typeof useSearchGroup> }) {
  const { group, homes, ready, invite, leave } = state;
  const mine = useWatchlistStore((s) => s.items);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const theirs = useMemo(() => homes.filter((h) => !mine[h.listing_key]), [homes, mine]);
  // Keyed on every partner home, not only the unsaved ones: saving one must not refetch.
  const docs = useLiveDocs(useMemo(() => homes.map((h) => h.listing_key), [homes]));

  if (!ready) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const makeInvite = (who: string) =>
    run(async () => {
      await invite(who);
      track("search_together_invited");
      setOpen(false);
    });

  const others = group?.others ?? [];
  const err = error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>;

  if (others.length === 0) {
    return (
      <div className="border border-border bg-card/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex min-w-0 flex-1 items-start gap-2 text-sm">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
            <span>
              {group?.invitePath
                ? "Send this link to the person you search with. When they join, you each see the homes the other saves."
                : "Buying with someone? Invite them, and you each see the homes the other saves."}
            </span>
          </p>
          {!group && !open && <button type="button" onClick={() => setOpen(true)} className={BTN}>Invite</button>}
          {group && !group.invitePath && (
            <button type="button" disabled={busy} onClick={() => makeInvite(group.myName)} className={BTN}>Make an invite link</button>
          )}
        </div>
        {!group && open && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void makeInvite(name);
            }}
            className="mt-3 flex flex-wrap items-end gap-2"
          >
            <label className="min-w-[180px] flex-1 text-sm">
              Your first name, so they know who invited them
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={NAME_MAX}
                autoComplete="given-name"
                required
                className="mt-1 w-full border border-border bg-background px-3 py-2 text-base"
              />
            </label>
            <button type="submit" disabled={busy || !name.trim()} className={BTN}>{busy ? "Making…" : "Make the link"}</button>
          </form>
        )}
        {group?.invitePath && <InviteLink path={group.invitePath} onNew={() => makeInvite(group.myName)} />}
        {err}
      </div>
    );
  }

  const live = docs ? theirs.filter((h) => docs[h.listing_key]) : [];
  const gone = docs ? theirs.length - live.length : 0;
  const visible = expanded ? live : live.slice(0, LIMIT);
  const who = nameList(others);

  return (
    <div className="space-y-3 border border-border bg-card/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
          Saved by {who}
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {others.length + 1 < MAX_PEOPLE && !group?.invitePath && (
            <button type="button" disabled={busy} onClick={() => makeInvite(group!.myName)} className="min-h-[44px] underline hover:text-foreground">Invite another person</button>
          )}
          {confirmLeave ? (
            <span className="flex items-center gap-3">
              Stop sharing saved homes?
              <button type="button" disabled={busy} onClick={() => run(async () => { await leave(); setConfirmLeave(false); })} className="min-h-[44px] font-semibold text-foreground underline">Leave</button>
              <button type="button" onClick={() => setConfirmLeave(false)} className="min-h-[44px] underline">Stay</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmLeave(true)} className="min-h-[44px] underline hover:text-foreground">Leave</button>
          )}
        </div>
      </div>
      {group?.invitePath && <InviteLink path={group.invitePath} onNew={() => makeInvite(group.myName)} />}
      {err}

      {docs === null ? (
        <p className="text-sm text-muted-foreground">Loading their homes…</p>
      ) : live.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {homes.length === 0 ? `${who} has no saved homes yet.` : "No other homes for sale here now. The ones you both saved are in your watchlist above."}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {visible.map((h) => {
            const doc = docs[h.listing_key];
            const { savedBy, ...item } = h;
            return (
              <div key={h.listing_key} className="relative border border-border bg-card/40">
                <WatchButton
                  item={{ ...item, list_price: doc.ListPrice }}
                  className="absolute right-1.5 top-1.5 z-10 flex min-h-[44px] min-w-[44px] items-center justify-center rounded bg-background/70 p-1.5 backdrop-blur"
                />
                <Link href={`/properties/${h.listing_key}`} className="block">
                  <div className="relative aspect-[4/3] overflow-hidden bg-muted">
                    <ListingThumbnail src={h.thumb} alt={h.address || "Saved property"} className="absolute inset-0" sizes="200px" />
                  </div>
                  <div className="p-2">
                    <div className="terminal-font text-sm font-bold text-cyan-700 dark:text-cyan-400">{formatPrice(doc.ListPrice)}</div>
                    <p className="truncate text-xs text-foreground">{h.address || doc.UnparsedAddress}</p>
                    {h.city && <p className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">{h.city}</p>}
                    <p className="break-words text-xs text-foreground">{doc.ListOfficeName || "Brokerage unavailable"}</p>
                    {others.length > 1 && <p className="text-xs text-muted-foreground">Saved by {nameList(savedBy)}</p>}
                  </div>
                </Link>
              </div>
            );
          })}
        </div>
      )}
      {live.length > LIMIT && <ShowMoreButton expanded={expanded} hiddenCount={live.length - LIMIT} onToggle={() => setExpanded((v) => !v)} />}
      {gone > 0 && <p className="text-xs text-muted-foreground">{gone} more {gone === 1 ? "is" : "are"} no longer for sale.</p>}
    </div>
  );
}
