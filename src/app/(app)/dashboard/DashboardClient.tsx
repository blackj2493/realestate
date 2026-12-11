"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import {
  getConfig,
  saveConfig,
  normalizeConfig,
  getProfile,
  stampVisit,
  DEFAULT_ACTIVITY_LENS,
  DEFAULT_PERSONA,
  type DashboardConfig,
  type MarketActivityLens,
} from "@/lib/dashboard/config";
import { fetchServerConfig, pushConfig } from "@/lib/dashboard/configSync";
import { BOARDS, type BoardId } from "@/lib/dashboard/boards";
import { orderBoardsForPersona } from "@/lib/dashboard/personaDashboard";
import MissionControlHeader from "@/components/dashboard/MissionControlHeader";
import PlaylistBoard from "@/components/dashboard/PlaylistBoard";
import MarketActivityControls from "@/components/dashboard/MarketActivityControls";
import MarketActivityPanel from "@/components/dashboard/MarketActivityPanel";
import RecentlyViewed from "@/components/dashboard/RecentlyViewed";
import MarketPulse from "@/components/dashboard/MarketPulse";
import { defaultPulseType } from "@/lib/dashboard/marketPulse";
import NeighbourhoodLeaderboard from "@/components/dashboard/NeighbourhoodLeaderboard";
import RegionScorecard from "@/components/dashboard/RegionScorecard";
import RegionComparisonTiles from "@/components/dashboard/RegionComparisonTiles";
import RegionDrilldown, { sectionSummary } from "@/components/dashboard/RegionDrilldown";
import WatchlistSection from "@/components/dashboard/WatchlistSection";
import BubbleSections from "@/components/dashboard/BubbleSections";
import CityAlertBell from "@/components/dashboard/CityAlertBell";
import TodayBrief from "@/components/dashboard/actionfeed/TodayBrief";
import { ModuleHead } from "@/components/daylight/primitives";
import MarketPicker from "@/components/dashboard/MarketPicker";
import TrackedMarketsBar from "@/components/dashboard/TrackedMarketsBar";
import MarketTemperature from "@/components/dashboard/MarketTemperature";
import BudgetCard from "@/components/dashboard/BudgetCard";
import MyHomeCard from "@/components/dashboard/MyHomeCard";
import AlertFilterPrompt from "@/components/dashboard/AlertFilterPrompt";
import PasskeyPrompt from "@/components/auth/PasskeyPrompt";
import SignedOutBar, { DASHBOARD_SIGN_UP_HREF } from "@/components/dashboard/SignedOutBar";
import { formatRegionLabel } from "@/lib/regions/formatRegionLabel";
import { regionArea, defaultAlertScopeForRegion } from "@/lib/dashboard/area";
import { useBubblesStore } from "@/lib/bubbles/useBubbles";
import type { PersonaType } from "@/lib/personas/personaConfig";
import type { SeenEvents } from "@/lib/dashboard/feedEvents";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** The market a signed-out visitor sees. Held in memory only: it is never saved, so a
 *  later sign-up starts with the visitor's own areas, not ours. */
export const SIGNED_OUT_CITY = "Toronto";

/** Boards whose values are VOW data (True DOM). Locked without a verified sign-in. */
const SIGNED_OUT_LOCKED_BOARDS: ReadonlySet<BoardId> = new Set<BoardId>(["high_dom"]);

/**
 * `signedOut`: the same dashboard, in the same order, for a visitor with no session.
 * Toronto is the market. Personal parts (areas, alerts, saved config) send the visitor
 * to sign-up; VOW parts lock (the APIs also strip VOW values for anonymous callers).
 */
export default function DashboardClient({ signedOut = false }: { signedOut?: boolean }) {
  const router = useRouter();
  const goSignUp = () => router.push(DASHBOARD_SIGN_UP_HREF);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<DashboardConfig>({
    regions: [],
    boards: [],
    marketActivity: { ...DEFAULT_ACTIVITY_LENS },
    persona: DEFAULT_PERSONA,
    lastVisitAt: null,
  });
  const [name, setName] = useState<string | undefined>(undefined);
  // The city the single-region intelligence tiles (Neighbourhood Heat + Market
  // Pulse) are focused on. Shared so both stay in sync; falls back to the first
  // configured region until the user picks another (and if the picked one is
  // later removed from the config).
  const [intelRegion, setIntelRegion] = useState<string | null>(null);
  // The workspace card stays open while the user builds it (areas and boards apply live).
  // Opened on first run (no regions), by the header button, or by the collapsed bar's ADD;
  // collapsed via "Done".
  const [pickerOpen, setPickerOpen] = useState(false);
  // The previous-visit cutoff for the action feed. Captured + re-stamped once on
  // entry so "since last visit" compares against the PRIOR session, not now.
  const [sinceVisit, setSinceVisit] = useState<number | null>(null);
  // No visit on record (this device or the server): the feed shows the last 7 days, so
  // "Since your last visit" would be false on the first one.
  const [firstVisit, setFirstVisit] = useState(false);
  // This visit's start: saved-home events first seen now are stamped with it (feedEvents).
  const [visitStart] = useState(() => Date.now());

  // Exactly one section on the dashboard may open itself on a first visit
  // (RegionDrilldown.autoOpenFirstRun). Bubbles lead the band and claim it when the user
  // has any, so a city only takes the job once we KNOW there are none — gating on
  // `bubblesLoaded` stops a city latching open in the beat before the store answers.
  // Both selectors return primitives, so neither creates a new object per render.
  const bubblesLoaded = useBubblesStore((s) => s.loaded);
  const bubbleCount = useBubblesStore(
    (s) => Object.values(s.items).filter((b) => b.area_type !== "city").length
  );
  const cityMayAutoOpen = bubblesLoaded && bubbleCount === 0;

  /**
   * Another device wrote a newer config while this tab held an older copy. Take theirs.
   *
   * This tab's pending edit is dropped, which is the point: the old behaviour was to
   * overwrite, and overwriting is what erased saved areas across devices while their
   * alert rows (stored in a different table) survived and kept emailing. Losing one lens
   * tweak is the cheaper failure. We do not push back — pushConfig has already advanced
   * its baseline, so a re-push here would just start a ping-pong between two tabs.
   */
  const adoptServer = (raw: unknown) => {
    const merged = normalizeConfig(raw);
    setConfig(merged);
    saveConfig(merged);
    setPickerOpen(merged.regions.length === 0);
  };

  const push = (c: DashboardConfig) => pushConfig(c, { onServerNewer: adoptServer });

  // Hydrate localStorage-first (instant paint), then reconcile with the server
  // copy (dashboard_prefs, migration 096) so the config follows the ACCOUNT, not
  // the browser. Server wins on load AND on a conflicting write (see adoptServer).
  useEffect(() => {
    if (signedOut) {
      // In memory only: no localStorage write, no server sync, no visit stamp.
      setConfig(normalizeConfig({ regions: [SIGNED_OUT_CITY] }));
      setSinceVisit(Date.now() - SEVEN_DAYS_MS);
      setReady(true);
      return;
    }
    const cfg = getConfig();
    setConfig(cfg);
    setName(getProfile()?.fullName);
    const previous = stampVisit();
    setSinceVisit(previous ?? Date.now() - SEVEN_DAYS_MS);
    setFirstVisit(previous === null);
    setPickerOpen(cfg.regions.length === 0); // first run → open the live setup card
    setReady(true);

    let cancelled = false;
    (async () => {
      const server = await fetchServerConfig();
      if (cancelled || server.unavailable) return; // signed-out/offline → local-only
      if (server.config) {
        const merged = normalizeConfig(server.config);
        // The action-feed cutoff should honour visits from OTHER devices too.
        const serverPrev = merged.lastVisitAt;
        if (serverPrev !== null && (previous === null || serverPrev > previous)) {
          setSinceVisit(serverPrev);
          setFirstVisit(false);
        }
        merged.lastVisitAt = Date.now(); // re-stamp this visit on the merged copy
        setConfig(merged);
        saveConfig(merged);
        push(merged);
        setPickerOpen(merged.regions.length === 0);
      } else {
        // Signed in but never synced — seed the server from this device.
        push({ ...cfg, lastVisitAt: Date.now() });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (c: DashboardConfig) => {
    setConfig(c);
    if (signedOut) return; // lens/persona changes apply to this view only
    saveConfig(c);
    push(c);
  };

  // Auto-apply: add/remove a single region live so its dashboard sections appear/disappear
  // instantly. Functional updates keep rapid clicks from racing on a stale `config`.
  const addRegion = (area: string) => {
    if (signedOut) return goSignUp();
    let added = false;
    setConfig((prev) => {
      if (!area || prev.regions.includes(area)) return prev;
      added = true;
      const next = { ...prev, regions: [...prev.regions, area] };
      saveConfig(next);
      push(next);
      return next;
    });
    // Tiered default-ON alerts (§176): materialize the area's new-listing alert as a
    // city bubble the nightly worker can deliver against, so "add an area" also turns on
    // its email. Whole cities default to 'filtered' (the current dashboard lens) to avoid
    // a city-wide firehose; communities/neighbourhoods default to 'all'. Best-effort —
    // never blocks the (local, instant) region add; the section bell is the manual fallback.
    if (added) void ensureAreaAlert(area);
  };
  const removeRegion = (area: string) => {
    if (signedOut) return goSignUp();
    setConfig((prev) => {
      const next = { ...prev, regions: prev.regions.filter((r) => r !== area) };
      saveConfig(next);
      push(next);
      // Dropping the last area leaves nothing to show, and TrackedMarketsBar hides itself
      // at zero — so reopen the workspace card rather than strand the user on a blank page.
      if (next.regions.length === 0) setPickerOpen(true);
      return next;
    });
    // Keep alerts from outliving the visible area: removing a region also removes its
    // auto-created city alert (its bell lives on the section that just disappeared).
    // Drawn/school bubbles are unaffected. Re-adding the area re-creates the alert.
    void removeAreaAlert(area);
  };

  // Find this region's materialized city-alert bubble in the store, if any.
  const findCityAlert = (area: string) =>
    Object.values(useBubblesStore.getState().items).find(
      (b) => b.area_type === "city" && b.source.kind === "city" && b.source.city === area
    );

  const ensureAreaAlert = async (area: string) => {
    await useBubblesStore.getState().init(); // idempotent; sets signedIn + loads rows
    const store = useBubblesStore.getState();
    if (!store.signedIn || findCityAlert(area)) return;
    const scope = defaultAlertScopeForRegion(area, config.marketActivity);
    await store.create({
      name: area,
      area_type: "city",
      polygon: [],
      source: { kind: "city", city: area },
      filters: scope === "filtered" ? { lens: config.marketActivity } : null,
      alert_scope: scope,
    });
  };

  const removeAreaAlert = async (area: string) => {
    await useBubblesStore.getState().init();
    const store = useBubblesStore.getState();
    if (!store.signedIn) return;
    const existing = findCityAlert(area);
    if (existing) await store.remove(existing.id);
  };

  // A NEW set of filters is a new question, so clear the prompt's dismissal: AlertFilterPrompt
  // offers to apply THESE filters once, and goes quiet again the moment the user answers.
  const updateLens = (lens: MarketActivityLens) =>
    update({ ...config, marketActivity: lens, alertPromptDismissed: false });
  const dismissAlertPrompt = () => update({ ...config, alertPromptDismissed: true });
  const dismissBudgetPrompt = () => update({ ...config, budgetPromptDismissed: true });
  const dismissMyHomePrompt = () => update({ ...config, myHomePromptDismissed: true });

  // The Today brief records which saved-home events it has shown. Written from the LATEST
  // config (a ref), not a render's copy: it lands while the server copy may still be merging.
  const configRef = useRef(config);
  useEffect(() => {
    configRef.current = config;
  }, [config]);
  const recordSeen = useCallback(
    (seenEvents: SeenEvents) => {
      const next = { ...configRef.current, seenEvents };
      configRef.current = next;
      setConfig(next);
      saveConfig(next);
      push(next);
    },
    // push is the stable sync helper from this component's sync hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const updatePersona = (persona: PersonaType) => update({ ...config, persona });
  // Boards have no server-side twin the way areas do (see MarketPicker), so unlike
  // addRegion/removeRegion this is a plain config write.
  const toggleBoard = (id: BoardId) =>
    update({
      ...config,
      boards: config.boards.includes(id)
        ? config.boards.filter((b) => b !== id)
        : [...config.boards, id],
    });

  if (!ready) return <div className="min-h-app bg-background" aria-busy="true" />;

  // Persona reorders which boards lead (non-destructive — config.boards stays the
  // user's enable/disable set). The lens then hides boards that don't apply to the
  // current transaction mode — the sale-only investor boards (cap rate, capital burn,
  // suite) drop out in "For Rent" mode, where the rental-native boards adapt in place.
  // This one array feeds both the built-in city sections and the saved bubble sections.
  const lensScope = config.marketActivity.transactionType;
  const enabledBoards = orderBoardsForPersona(config.persona, config.boards)
    .map((id) => BOARDS[id])
    .filter(Boolean)
    .filter((b) => b.scopes.includes(lensScope));
  const hasRegions = config.regions.length > 0;
  // Effective focus city for the intelligence tiles: the user's pick if it's still
  // a configured region, else the first region.
  const intelActive =
    intelRegion && config.regions.includes(intelRegion) ? intelRegion : config.regions[0];

  return (
    <div className="min-h-app bg-background text-foreground">
      <MissionControlHeader
        name={name}
        persona={config.persona}
        onPersonaChange={updatePersona}
        // Toggle the one workspace card open/closed — but never let it close while the
        // workspace is empty, which would leave a blank dashboard behind it.
        onToggleConfig={() => (signedOut ? goSignUp() : setPickerOpen((v) => !v || !hasRegions))}
      />

      {/* Safe-area insets via max() so they only ever ADD to the existing
          gutters (env() = 0 off-notch → pixel-identical to the original
          px-4 py-6). Keeps the bottom compliance line clear of the home
          indicator without changing desktop spacing. */}
      <main className="mx-auto max-w-[1600px] space-y-8 pt-6 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {signedOut ? <SignedOutBar city={SIGNED_OUT_CITY} /> : <PasskeyPrompt />}

        <TodayBrief
          regions={config.regions}
          lens={config.marketActivity}
          persona={config.persona}
          sinceMs={sinceVisit}
          seen={config.seenEvents}
          visitStart={visitStart}
          onSeen={signedOut ? undefined : recordSeen}
          mode={
            signedOut
              ? { kind: "signedOut", city: SIGNED_OUT_CITY }
              : firstVisit || sinceVisit === null
                ? { kind: "firstVisit" }
                : { kind: "returning", sinceMs: sinceVisit }
          }
          onAddMarkets={() => {
            if (signedOut) return goSignUp();
            setPickerOpen(true);
            // The picker renders below the brief; bring it into view on the next frame,
            // once it exists (it may already be open on a first run).
            requestAnimationFrame(() =>
              document.getElementById("market-picker")?.scrollIntoView({ behavior: "smooth", block: "start" })
            );
          }}
        />

        {/* Above the saved homes, because it changes them: each card says whether it fits.
            Personal (income), so never for a signed-out visitor. */}
        {!signedOut && (
          <BudgetCard
            regions={config.regions}
            firstVisit={firstVisit}
            dismissed={config.budgetPromptDismissed === true}
            onDismiss={dismissBudgetPrompt}
          />
        )}

        {/* The owner's side: what homes like theirs sell for. Personal, so signed in only. */}
        {!signedOut && (
          <MyHomeCard dismissed={config.myHomePromptDismissed === true} onDismiss={dismissMyHomePrompt} />
        )}

        <WatchlistSection persona={config.persona} />

        {/* Area edits go through addRegion/removeRegion, NOT a raw config write. Editing
            config.regions directly is what let "Customize Workspace" remove an area from
            the dashboard while its alert row kept emailing, with no UI left to mute it. */}
        {pickerOpen && (
          <div id="market-picker" className="scroll-mt-4">
          <MarketPicker
            selected={config.regions}
            boards={config.boards}
            onAdd={addRegion}
            onRemove={removeRegion}
            onToggleBoard={toggleBoard}
            onDone={() => setPickerOpen(false)}
          />
          </div>
        )}

        {/* Collapsed picker: the set that drives every panel below, editable in place. */}
        {!pickerOpen && hasRegions && (
          <TrackedMarketsBar
            regions={config.regions}
            onRemove={removeRegion}
            onEdit={() => (signedOut ? goSignUp() : setPickerOpen(true))}
          />
        )}

        {/* Whole-market read (all home types): placed ABOVE the filters because the filters
            do not apply to it. */}
        {hasRegions && <MarketTemperature regions={config.regions} />}

        {hasRegions && (
          <MarketActivityControls lens={config.marketActivity} onChange={updateLens} />
        )}

        {/* Sits under the filters because it is ABOUT them: the areas you already saved
            still email everything, and these filters are what would narrow them. */}
        {hasRegions && !signedOut && (
          <AlertFilterPrompt
            regions={config.regions}
            lens={config.marketActivity}
            dismissed={config.alertPromptDismissed === true}
            onDismiss={dismissAlertPrompt}
          />
        )}

        {hasRegions && (
          <RegionScorecard
            regions={config.regions}
            propertyTypes={config.marketActivity.propertyTypes}
            minBeds={config.marketActivity.minBeds}
            minBaths={config.marketActivity.minBaths}
            minGarage={config.marketActivity.minGarage}
            minFrontage={config.marketActivity.minFrontage}
            basement={config.marketActivity.basement}
            // Clear only the property filters; keep the chosen time window and sale/lease.
            onClearFilters={() =>
              updateLens({
                ...config.marketActivity,
                propertyTypes: [],
                minBeds: 0,
                bedsExact: false,
                minBaths: 0,
                bathsExact: false,
                minGarage: 0,
                garageExact: false,
                basement: "any",
                minFrontage: 0,
              })
            }
          />
        )}

        {/* Signed out, every tile is built from VOW sold medians, so it would show only
            dashes. The scorecard above already carries the lock for this data. */}
        {hasRegions && !signedOut && (
          <RegionComparisonTiles
            regions={config.regions}
            persona={config.persona}
            lens={config.marketActivity}
          />
        )}

        {/* Custom areas the user drew/saved lead the drill-down band — they're a
            deliberate, hand-picked focus, so they sit above the broader cities. */}
        <BubbleSections
          lens={config.marketActivity}
          enabledBoards={enabledBoards}
        />

        {/* City sections used to run straight on from the bubbles with no band label of
            their own, so a city read as one more saved bubble — while carrying none of a
            bubble's chrome (no icon, no subtitle, no Terminal link, a different bell).
            Its own rule says which object this is; the icon lines the rows up. */}
        {hasRegions && (
          <div className="flex items-center justify-between border-b border-border pb-2">
            <h2 className="terminal-font flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
              <Building2 className="h-3.5 w-3.5 text-cyan-700 dark:text-cyan-400" />
              My Cities
            </h2>
          </div>
        )}

        {hasRegions &&
          config.regions.map((loc, i) => {
            const area = regionArea(loc);
            return (
              // The bell mirrors the per-bubble alert toggle: city sections are
              // localStorage-only, so it materializes an area_type 'city' bubble row
              // the nightly worker can deliver against (see CityAlertBell).
              <RegionDrilldown
                key={loc}
                title={formatRegionLabel(loc)}
                persistKey={`city:${loc}`}
                autoOpenFirstRun={i === 0 && cityMayAutoOpen}
                summary={sectionSummary(config.marketActivity, enabledBoards.length)}
                icon={
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-cyan-600/15 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300">
                    <Building2 className="h-4 w-4" />
                  </div>
                }
                mobileDetail={
                  <CityAlertBell city={loc} lens={config.marketActivity} variant="detail" />
                }
                actions={<CityAlertBell city={loc} lens={config.marketActivity} />}
              >
                <MarketActivityPanel area={area} lens={config.marketActivity} />

                {enabledBoards.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No boards enabled — add metrics via Add Markets.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {enabledBoards.map((b) => (
                      <PlaylistBoard
                        key={b.id}
                        board={b}
                        area={area}
                        lens={config.marketActivity}
                        locked={signedOut && SIGNED_OUT_LOCKED_BOARDS.has(b.id)}
                      />
                    ))}
                  </div>
                )}
              </RegionDrilldown>
            );
          })}

        {/* Region intelligence: neighbourhood leaderboard + price trend. A shared city
            switcher (rendered inside each tile when >1 region) keeps them in sync. */}
        {hasRegions && (
          <NeighbourhoodLeaderboard
            regions={config.regions}
            selected={intelActive}
            onSelect={setIntelRegion}
          />
        )}

        {hasRegions && (
          <section className="space-y-3">
            <ModuleHead title="Market Intelligence Pulse" />
            <MarketPulse
              regions={config.regions}
              selected={intelActive}
              onSelect={setIntelRegion}
              defaultType={defaultPulseType(config.marketActivity?.propertyTypes)}
            />
          </section>
        )}

        {hasRegions && !signedOut && <RecentlyViewed />}

        {/* TRREB §6.3(i)/(k) — reliability + bona-fide-consumer notice. */}
        <p className="border-t border-border pt-6 text-center text-[11px] leading-relaxed text-muted-foreground">
          Data is deemed reliable but is not guaranteed accurate by PROPTX. Information herein
          must only be used by consumers that have a bona fide interest in the purchase, sale, or
          lease of real estate and may not be used for any commercial purpose. Powered by PROPTX
          MLS®.{" "}
          <Link href="/operated-by" className="underline underline-offset-2 hover:text-foreground">
            Operated under licence
          </Link>
          .
        </p>
      </main>
    </div>
  );
}
