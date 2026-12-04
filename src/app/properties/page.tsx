/**
 * Command Center — persona-driven 100vh investor terminal.
 * Left: deck.gl 3D map (yield-colored). Right: property ledger.
 * Queries Typesense exclusively (CLAUDE.md §3B), capped at 100 listings (§4).
 */

"use client";

import PersonaLens from "@/components/dashboard/PersonaLens";
import React, { useEffect, useCallback, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";

import {
  TopCommandBar,
  LedgerPanel,
  MapControlRail,
  MapDrawer,
  MapModeDock,
  MapStatusHUD,
  MapTimeline,
  MapCommandPalette,
  MobileMapTools,
  ActiveLensBar,
  LocationBoundsNotice,
} from "@/components/CommandCenter";
import QuickLookPanel from "@/components/CommandCenter/QuickLookPanel";
import SaveBubbleButton from "@/components/CommandCenter/SaveBubbleButton";
import VowGateOverlay from "@/components/auth/VowGateOverlay";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useOpenListing } from "@/hooks/useOpenListing";
import { useCommandCenterStore } from "@/lib/stores/commandCenterStore";
import { readLastCamera } from "@/lib/map/lastCamera";
import { PERSONA_CONFIG } from "@/lib/personas/personaConfig";
import { getMapMetric, bandFilterClause } from "@/lib/personas/mapMetrics";
import { searchListings } from "@/lib/typesense/client";
import type { ListingDocument, SearchOptions, SearchResult } from "@/lib/typesense/client";
import { FACET_FIELDS, readStepper } from "@/lib/filters/filterRegistry";
import {
  DESC_SIGNALS_KEY,
  DESCRIPTION_SIGNAL_FIELD,
  descriptionTextQuery,
  isDescriptionFilterActive,
  locationFilterClause,
} from "@/lib/filters/descriptionFilters";
import { DESCRIPTION_SEARCH_ENABLED } from "@/lib/search/searchConfig";
import { isInvestorLayerActive, priceConfig } from "@/lib/filters/fundamentals";
import { buildTerminalCoreClauses } from "@/lib/filters/terminalQuery";
import { schoolScoreField, schoolMapColor } from "@/lib/schools/schoolLens";
import { buildSchoolFilterClause } from "@/lib/schools/schoolFilterClause";
import { useCommuteIsochrone } from "@/hooks/useCommuteIsochrone";
import { useBubbleHydration } from "@/hooks/useBubbleHydration";
import { boundsAroundPoint, fetchSoldComps } from "@/lib/sold/fetchSoldComps";
import { queryPlan } from "@/lib/sold/layers";
import { mergeLayers } from "@/lib/sold/mergeLayers";
import { PROPERTY_TYPE_OPTIONS } from "@/lib/dashboard/propertyTypes";
import { paramsToChips, hasStructuredParams } from "@/lib/search/chipUrl";
import { syncChips } from "@/lib/search/chipApply";
import { useIsAuthed } from "@/hooks/useIsAuthed";
import { passesDealGrade } from "@/lib/dealScore/gradeFilter";
import { hydrateTerminalPersona } from "@/lib/personas/personaStore";
import { isDescriptionSignalId } from "@/lib/listings/descriptionSignals";
import { childCareFilterClause } from "@/lib/childcare/childCareFilterClause";

/**
 * Reverse map: raw PropertySubType spelling → dashboard key used by the sold route.
 * Built from PROPERTY_TYPE_OPTIONS.variants so it stays in sync with one source.
 * Used to convert universalFilters.homeType (raw spellings from RESIDENTIAL_TYPE_OPTIONS)
 * into the dashboard keys that variantsForKeys() in the sold route understands.
 */
const SUBTYPE_TO_DASHBOARD_KEY: ReadonlyMap<string, string> = new Map(
  PROPERTY_TYPE_OPTIONS.flatMap((opt) => opt.variants.map((v) => [v, opt.key] as [string, string]))
);

// URL/saved-market camera seeds must fire on genuine navigation but NOT re-fire when
// the terminal merely REMOUNTS. Mobile opens a listing via a full route push, so
// pressing Back remounts this whole page; a per-instance useRef guard resets on that
// remount and would replay the onboarding seed, snapping the camera back to the seeded
// market (e.g. Brampton) over wherever the user had browsed. Keying the "already
// seeded" markers at MODULE scope (by param VALUE where there is one) makes them
// idempotent across remounts, while a genuinely new value still seeds. AlphaMap's
// lastCamera restore then returns the map to where the user actually left it. These
// reset only on a full page reload — exactly the intended lifetime.
let seededCityValue: string | null = null;
let seededCenterKey: string | null = null;
let seededSignalValue: string | null = null;
let seededAgeValue: string | null = null;
// ?age= accepts only the registry's Property Age values (TRREB ApproximateAge buckets).
const AGE_PARAM_VALUES = new Set(["New", "0-5", "6-15", "16-30", "31-50", "51-99", "100+"]);

/** Valid description-signal ids in a `?signal=a,b` param; unknown ids are dropped. */
function signalParamIds(raw: string | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(isDescriptionSignalId))];
}

// Same remount problem, second casualty: the mobile list/map toggle. It used to be
// per-instance useState defaulting to "map", so every Back from a listing dropped the
// user onto the MAP no matter which pane they had opened the listing from — they saw
// the list for an instant (the browser's back-gesture paint of the old frame) and then
// it flipped to the map once React remounted. Holding the choice at MODULE scope keeps
// it across the remount with zero flash and no hydration risk (the server and a cold
// client both start from the "map" default).
//
// Deliberately NOT mirrored into sessionStorage. Doing so let a COLD document load open
// straight into the list, where the map pane is display:none and its canvas measures
// 0×0 — so DeckGL never fires a non-zero onResize, AlphaMap never reports a viewport
// box, and the first-load hold in performSearch waited on a report that could not
// arrive (the ledger stuck on "SCANNING MARKET DATA…"). Module scope only means a cold
// load always opens on the map, which measures itself, and this survives exactly the
// case that was reported: the soft-nav Back from a listing.
let lastMobileView: "list" | "map" = "map";

// deck.gl + mapbox must load client-only
const AlphaMap = dynamic(() => import("@/components/Map/AlphaMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-slate-950">
      <Loader2 className="h-6 w-6 animate-spin text-cyan-500" />
    </div>
  ),
});

// Compliance: never retrieve/render more than 100 listings per UI query.
const MAX_LISTINGS = 100;
// Neutral sort for the basic-browse modes (rent / commercial), where the persona
// metric sorts (cap rate, yield) don't apply.
const BASIC_SORT = "ListPrice";

// Heavy fields the terminal map/ledger never RENDER — trimmed from the bulk query so each
// search stays light. Audited 2026-06 against every terminal consumer (map color, ledger
// columns, deal score, persona ranking, AlphaBadge, comps anchor, Quick Look): the school
// SCORE fields ARE used (kept), but school NAMES/distances, NearbySchools (filter-only,
// applied server-side), PropertyHash, and amenity NAMES are not. RawImages/RawRooms are
// detail/compare-only. This is the superset of searchListings' default (RawImages,RawRooms)
// and is passed ONLY here — other callers (SEO school pages, detail, compare) keep the
// conservative default so nothing they display is trimmed.
const TERMINAL_EXCLUDE_FIELDS = [
  "RawImages",
  "RawRooms",
  "NearbySchools",
  "ElemPublicSchool",
  "ElemPublicDistanceKm",
  "ElemCatholicSchool",
  "ElemCatholicDistanceKm",
  "SecPublicSchool",
  "SecPublicDistanceKm",
  "SecCatholicSchool",
  "SecCatholicDistanceKm",
  "PropertyHash",
  "NearestGroceryName",
  "NearestRecCentreName",
].join(",");

function CommandCenterContent() {
  const searchParams = useSearchParams();
  const isAuthed = useIsAuthed();
  const {
    activePersona,
    setActivePersona,
    filters,
    universalFilters,
    searchResult,
    setSearchResult,
    setIsLoading,
    setError,
    setTotalCount,
    location,
    setLocation,
    descriptionCountsWanted,
    setDescriptionSignalCounts,
    pickCountClauses,
    setPickCounts,
    selectedProperty,
    setIsTerminalOpen,
    commute,
    school,
    amenity,
    childCare,
    mapBounds,
    setMapBounds,
    selectedIds,
    showSelectedOnly,
    minDealGrade,
    dealInputsById,
    totalCount,
    colorMetricId,
    colorBand,
    drawPolygon,
    transactionMode,
    propertyClass,
    activeLayers,
    soldWindowDays,
    setSoldLocked,
    soldLocked,
    setSoldCount,
    searchPin,
    enterComps,
    exitComps,
    setUniversalFilter,
    setFilter,
    setSchool,
    addFilter,
    removeAddedFilter,
    setFlyTo,
    setSearchPin,
  } = useCommandCenterStore();

  // Property-open routing: mobile (≤767) → full report; desktop → Quick Look drawer.
  const openListing = useOpenListing();
  const isMobile = useIsMobile(767);

  // Is the map pane actually rendered (and therefore able to measure itself and report
  // a viewport box)? Desktop always shows it; on a phone only the map half of the
  // toggle does. Read by performSearch's first-load hold below. A ref, not a dep —
  // toggling panes must not invalidate performSearch and fire a redundant re-query;
  // when the map does become visible it reports bounds, and mapBounds IS a dep.
  // Starts true: the map is the default pane, so the hold behaves as before on a cold
  // start, and the effect beside the mobileView state keeps it honest after that.
  const mapPaneVisibleRef = useRef(true);

  // Fetch the commute isochrone polygon when destination/mode/minutes change.
  useCommuteIsochrone();

  // If the user landed via /properties?bubble=<id>, restore that saved state.
  useBubbleHydration();

  // Drag-resizable ledger width (persisted). Map fills the remaining space.
  const LEDGER_MIN = 400;
  const LEDGER_MAX = 1000;
  const [ledgerWidth, setLedgerWidth] = useState(620);
  useEffect(() => {
    const saved = Number(localStorage.getItem("ledgerWidth"));
    if (saved >= LEDGER_MIN && saved <= LEDGER_MAX) setLedgerWidth(saved);
  }, []);
  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) =>
      setLedgerWidth(Math.min(LEDGER_MAX, Math.max(LEDGER_MIN, window.innerWidth - ev.clientX)));
    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLedgerWidth((w) => {
        localStorage.setItem("ledgerWidth", String(Math.round(w)));
        return w;
      });
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  // Seed location from URL (?city= / ?search=). SEEDS ONCE per distinct param — it must
  // not re-assert itself afterwards. Re-running whenever `location` changed made the URL
  // fight the user: clearing the search box (or tapping the out-of-bounds notice, which
  // clears it via searchVisibleArea) set location to "", this effect saw ""  !== "Toronto"
  // and immediately put "Toronto" back. Arriving via a ?city= link meant the place filter
  // could never be cleared at all. Mirrors the hydratedParamsRef guard below.
  useEffect(() => {
    const cityParam = searchParams.get("city") || searchParams.get("search") || "";
    if (!cityParam || seededCityValue === cityParam) return;
    seededCityValue = cityParam;
    setLocation(cityParam);
  }, [searchParams, setLocation]);

  // Persona unification (fix #6): open the terminal on the ONE shared lens instead of
  // a private in-memory state that always cold-started on Flippers. Resolve once on
  // mount — explicit ?lens= > the persona saved in the dashboard config (or adopted
  // from the account) > the Homebuyer default — and let setActivePersona write any
  // change back through so the terminal, dashboard and listing pages stay in sync.
  const personaHydratedRef = useRef(false);
  useEffect(() => {
    if (personaHydratedRef.current) return;
    personaHydratedRef.current = true;
    void hydrateTerminalPersona(searchParams.get("lens"), setActivePersona);
  }, [searchParams, setActivePersona]);

  // Center deep link (?lat=&lng=[&z=][&pin=]) — e.g. the address-profile "open the
  // map here" link. Rides the flyTo path (which also reports the framed viewport,
  // so results render with no manual pan) and drops the search pin so the subject
  // address is visible among the listings. Deliberately carries NO ?city=: bounds
  // scope the query, so feed-vs-geocoder naming (Nepean vs Barrhaven) can't hide
  // nearby inventory. Guarded to fire once per distinct center.
  useEffect(() => {
    const lat = Number(searchParams.get("lat"));
    const lng = Number(searchParams.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return;
    const key = `${lat},${lng},${searchParams.get("z") ?? ""},${searchParams.get("pin") ?? ""}`;
    if (seededCenterKey === key) return;
    seededCenterKey = key;
    const zRaw = Number(searchParams.get("z"));
    const zoom = Number.isFinite(zRaw) ? Math.min(18, Math.max(8, zRaw)) : 14;
    setFlyTo({ lat, lng, zoom });
    const label = (searchParams.get("pin") ?? "").trim();
    // ?comps=1 opens the SOLD comps view around that point (sold-only layer, price
    // bounds reset) instead of dropping a plain pin — the destination for any surface
    // that says "see all N sold near here" (the renovation tool's sold strip today).
    // Same state the in-map "comps" affordances produce, so there is one comps mode.
    if (searchParams.get("comps") === "1") enterComps({ lat, lng, label: label || "This area" });
    else if (label) setSearchPin({ lat, lng, label });
  }, [searchParams, setFlyTo, setSearchPin, enterComps]);

  // Hydrate the FULL filter set from a deep link (?beds=&maxPrice=&type=…). A search
  // typed anywhere — the global header on any app page — serializes its parsed chips
  // into the URL (chipUrl); here we reconstruct those chips and run the SAME applier
  // the terminal's own NL bar uses (syncChips), so a deep link yields byte-identical
  // state to typing the query in place. Plain `?city=` links carry no structured key,
  // so the seed effect above handles them and this no-ops. Guarded to hydrate once per
  // distinct param string (re-navigating with new params re-hydrates; renders don't).
  const hydratedParamsRef = useRef<string | null>(null);
  useEffect(() => {
    const key = searchParams.toString();
    if (hydratedParamsRef.current === key) return;
    if (!hasStructuredParams(searchParams)) return;
    hydratedParamsRef.current = key;
    syncChips(paramsToChips(searchParams), {
      setUniversalFilter,
      setFilter,
      setLocation,
      setSchool,
      addFilter,
      removeAddedFilter,
      priceBounds: priceConfig(transactionMode),
    });
  }, [
    searchParams,
    setUniversalFilter,
    setFilter,
    setLocation,
    setSchool,
    addFilter,
    removeAddedFilter,
    transactionMode,
  ]);

  // Description-signal deep link (?signal=power_of_sale[,needs_work]) — opens the
  // terminal with those "In the description" filters already ticked, so a post or email
  // can link straight to e.g. every power-of-sale listing instead of telling the reader
  // which lens and pick to find. Seeds once per distinct value (module scope, like the
  // city seed) so clearing the chip afterwards is not undone by a remount.
  useEffect(() => {
    const raw = searchParams.get("signal");
    if (!DESCRIPTION_SEARCH_ENABLED || !raw || seededSignalValue === raw) return;
    seededSignalValue = raw;
    const ids = signalParamIds(raw);
    if (ids.length) setUniversalFilter(DESC_SIGNALS_KEY, ids);
  }, [searchParams, setUniversalFilter]);

  // Property-age deep link (?age=New,0-5) — e.g. /new-homes-hst "new and nearly-new homes
  // in {city}" opens the map with the Property Age filter already set. Seeds once per
  // distinct value (module scope, like the signal seed) so clearing it is not undone.
  useEffect(() => {
    const raw = searchParams.get("age");
    if (!raw || seededAgeValue === raw) return;
    seededAgeValue = raw;
    const ids = raw.split(",").filter((v) => AGE_PARAM_VALUES.has(v));
    if (!ids.length) return;
    setUniversalFilter("age", ids);
    addFilter("age");
  }, [searchParams, setUniversalFilter, addFilter]);

  const persona = PERSONA_CONFIG[activePersona];
  // The persona lens is residential-sale only (same gate as TopCommandBar).
  const phoneLens =
    (activeLayers.has("forSale") || activeLayers.has("forRent")) && isInvestorLayerActive(transactionMode, propertyClass);

  // First-load scope detector (fix #4). A "bare cold start" has none of: a typed/
  // seeded place, a draw area, an active commute zone, a dropped pin, or a deep-link
  // center/city/filter. Everything else is a form of explicit scope that keeps its
  // existing behavior. ONLY the bare case holds the first query for the map's
  // viewport box (see performSearch + the AlphaMap scopeToViewport prop) so the list
  // matches the map instead of spilling province-wide.
  const latParam = Number(searchParams.get("lat"));
  const lngParam = Number(searchParams.get("lng"));
  const hasCenterParam =
    Number.isFinite(latParam) &&
    Number.isFinite(lngParam) &&
    Math.abs(latParam) <= 90 &&
    Math.abs(lngParam) <= 180 &&
    !(latParam === 0 && lngParam === 0);
  const hasCityParam = Boolean(searchParams.get("city") || searchParams.get("search"));
  // A signal link asks for a rare kind of listing (power of sale is ~1 in 200), so it
  // opens province-wide; the viewport box would show a handful and hide the rest.
  const hasSignalParam = DESCRIPTION_SEARCH_ENABLED && signalParamIds(searchParams.get("signal")).length > 0;
  const wantViewportScope =
    !location &&
    !drawPolygon &&
    !commute.enabled &&
    !searchPin &&
    !hasCenterParam &&
    !hasCityParam &&
    !hasSignalParam &&
    !hasStructuredParams(searchParams);

  // NO saved-market seed here. Opening the terminal on the user's first saved dashboard
  // area sounded personal and behaved badly: regionCamera could place only 37 of 486 active
  // cities, so 63.5% of listings fell through to setLocation(area) — a Typesense TEXT query
  // that pinned the whole terminal to that string. Saving "Maple" also matched "Mapleton"
  // 130km away, and the map arrived carrying a "Maple only - Show N more" bar the user had
  // to notice and clear. Widening the lookup table would only have made the bad fallback
  // rarer.
  //
  // "Where you last looked" is a better answer and needs no table: AlphaMap restores the
  // persisted camera at mount (lib/map/lastCamera), falling back to INITIAL_VIEW_STATE on a
  // first-ever visit. A camera leaves `location` empty, so wantViewportScope stays true and
  // results follow the map — panning out of the restored area just works.
  //
  // Saved areas still drive alerts, the scorecard and the leaderboards, and the dashboard's
  // explicit "open this area on the map" links still fly the camera via regionMapHref. They
  // are simply no longer an implicit scope applied on every load.

  // Reopen where the user last left the map. Lives HERE, beside the URL-scope guards,
  // rather than inside AlphaMap's mount: a deep link (?lat/?lng, ?city=, chips) must always
  // win, and this is the one place that already knows about all of them. Restoring inside
  // AlphaMap instead broke exactly that — it made the mount-time camera survive a full page
  // load, which silently violated the "same lifetime as the camera restore" invariant the
  // flyTo nonce guard is written against, and a ?lat/?lng deep link stopped flying.
  //
  // Skipped when the store already holds a camera: that is AlphaMap's in-session restore
  // (mobile Back), which is more current than anything on disk. The two must not fight.
  const restoredCameraRef = useRef(false);
  useEffect(() => {
    if (restoredCameraRef.current) return;
    if (location || hasCityParam || hasCenterParam || hasStructuredParams(searchParams)) return;
    restoredCameraRef.current = true;
    if (useCommandCenterStore.getState().lastCamera) return;
    const cam = readLastCamera();
    if (cam) setFlyTo({ lat: cam.lat, lng: cam.lng, zoom: cam.zoom });
  }, [location, hasCityParam, hasCenterParam, searchParams, setFlyTo]);

  // NOTE: switching persona deliberately does NOT touch the map mode any more.
  // It used to drop the map into a per-persona default (Cashflow/Builders →
  // Heatmap), so tapping a lens replaced the pins — and with them every
  // individual listing — with aggregated hexes nobody asked for, and overwrote
  // the mode of anyone who had already chosen one. Mode is the reader's choice;
  // persona is the lens. The heatmap still colours by the active persona's
  // metric for whoever turns it on.

  // Builds the public-Typesense active-listings query (For Sale / For Rent) — all the
  // commute/school/draw/band/sort logic lives here. runActiveSearch runs it and RETURNS the
  // result without touching state, so the fan-out below can run it in parallel; the
  // Filters-panel pick counts reuse the same options, so a count is exactly that search.
  const activeSearchOptions = useCallback((): SearchOptions => {
    const investorLayer = isInvestorLayerActive(transactionMode, propertyClass);
    const coreClauses = buildTerminalCoreClauses({ transactionMode, propertyClass, universalFilters, filters });
    const schoolField = school.enabled ? schoolScoreField(school.level, school.system) : null;
    const schoolParts: string[] = [];
    if (schoolField && school.minScore > 0) schoolParts.push(`${schoolField}:>=${school.minScore}`);
    // Boundary when the board publishes one for this school AND this program; 2.5 km radius
    // when it does not. The two answer different questions, and the chip says which — see
    // buildSchoolFilterClause for the report that forced them apart.
    if (school.enabled && school.targetSchool)
      schoolParts.push(buildSchoolFilterClause(school.targetSchool, school.program).clause);
    // Walkability: nearest grocery / recreation within maxKm. "either" = OR across both.
    const amenityParts: string[] = [];
    if (amenity.enabled) {
      const g = `NearestGroceryKm:<=${amenity.maxKm}`;
      const r = `NearestRecCentreKm:<=${amenity.maxKm}`;
      if (amenity.kind === "grocery") amenityParts.push(g);
      else if (amenity.kind === "recreation") amenityParts.push(r);
      else amenityParts.push(`(${g} || ${r})`);
    }
    // Licensed child care (Toronto only): nearest infant / any / $10-a-day centre within maxKm.
    const childCareClause = childCareFilterClause({
      enabled: childCare.enabled,
      kind: childCare.kind,
      maxKm: childCare.maxKm,
    });
    const bandDef = colorBand ? getMapMetric(colorBand.metricId) : null;
    const bandClause = bandDef ? bandFilterClause(bandDef, colorBand!.index) : null;
    const drawClause =
      drawPolygon && drawPolygon.length >= 3
        ? `location:(${drawPolygon.map(([lng, lat]) => `${lat}, ${lng}`).join(", ")})`
        : null;
    // Description words take over `q` (Typesense has one per search), so the place string
    // moves into filter_by. Words search for-sale listings only — SearchRemarks is empty on
    // leases — so they are not applied in rent mode, where they could only ever match nothing.
    const descriptionQuery =
      DESCRIPTION_SEARCH_ENABLED && transactionMode === "sale" ? descriptionTextQuery(universalFilters) : null;
    const placeClause = descriptionQuery ? locationFilterClause(location) : null;
    const rawFilterBy = [...coreClauses, ...schoolParts, ...amenityParts, childCareClause, bandClause, drawClause, placeClause].filter(Boolean).join(" && ");
    const geoPolygon =
      commute.enabled && commute.polygon && commute.polygon.length >= 3
        ? commute.polygon.map(([lng, lat]) => [lat, lng] as [number, number])
        : undefined;
    // Lens-aware default sort (fix #4): the Homebuyer lens leads with FRESHNESS
    // (newest listed first, EntryTimestamp desc); the investor lenses keep their
    // deal-signal sort (cap rate / True DOM / lot width). The School lens still
    // overrides both, and the basic browse modes (rent / commercial) stay on price.
    const lensSort = activePersona === "smart" ? "EntryTimestamp" : persona.sortBy;
    return {
      query: location || "*",
      rawFilterBy,
      geoPolygon,
      filters: mapBounds ? { boundingBox: mapBounds } : undefined,
      perPage: MAX_LISTINGS,
      // Signal counts ride on the same query, and only while the "In the description"
      // section is on screen — a map pan with the Filters panel closed pays nothing.
      facetBy: [...FACET_FIELDS, ...(DESCRIPTION_SEARCH_ENABLED && descriptionCountsWanted ? [DESCRIPTION_SIGNAL_FIELD] : [])].join(","),
      excludeFields: TERMINAL_EXCLUDE_FIELDS,
      sortBy: schoolField ?? (investorLayer ? lensSort : BASIC_SORT),
      sortOrder: "desc",
      descriptionQuery,
    };
  }, [activePersona, transactionMode, propertyClass, universalFilters, filters, persona, school.enabled, school.level, school.system, school.minScore, school.targetSchool, school.program, amenity.enabled, amenity.kind, amenity.maxKm, childCare.enabled, childCare.kind, childCare.maxKm, colorBand, drawPolygon, commute.enabled, commute.polygon, location, mapBounds, descriptionCountsWanted]);
  const runActiveSearch = useCallback(
    (): Promise<SearchResult> => searchListings(activeSearchOptions()),
    [activeSearchOptions]
  );

  const performSearch = useCallback(async () => {
    // First-load viewport hold (fix #4): on a bare cold start with no explicit
    // scope, do NOT fire the province-wide unbounded query. Keep the skeleton up and
    // wait for AlphaMap to report its settled viewport (setMapBounds) — that flips
    // mapBounds (a dep here) and re-runs this with a bounding box, so the very first
    // result set matches the map. Any explicit scope (place / filter / draw / pin /
    // deep-link) makes wantViewportScope false and this branch never trips.
    //
    // Only hold while the map pane is actually on screen. A hidden map is display:none,
    // so DeckGL measures 0×0, dimsReady never flips and computeAndReportBounds() bails
    // (AlphaMap:207) — the report we are waiting for cannot arrive, and the hold becomes
    // a permanent "SCANNING MARKET DATA…". Reachable today by tapping List during the
    // first second of a cold load, before the map has measured itself. Running the
    // unscoped query is a worse result set but a recoverable one; the moment the map is
    // shown it reports a box and this re-runs scoped.
    if (wantViewportScope && !mapBounds && mapPaneVisibleRef.current) {
      setIsLoading(true);
      return;
    }
    setIsLoading(true);
    setError(null);
    const plan = queryPlan(activeLayers);
    try {
      // Derive basic filters for comp layers from universalFilters — mirrors how
      // buildTerminalCoreClauses extracts beds/baths/homeType for the active query.
      // Persona/investor analytics filters are intentionally excluded (comps have no
      // forward metrics like cap rate or yield).
      // Beds/Baths are stepper values ({ n, exact } once the popover is touched,
      // a bare number otherwise) — readStepper normalizes both, exactly like
      // buildTerminalCoreClauses does for the active query. Reading them as raw
      // numbers silently dropped the filter on comps (the object failed `> 0`).
      const beds = readStepper(universalFilters.beds ?? 0);
      const baths = readStepper(universalFilters.baths ?? 0);
      const homeTypeRaw = (universalFilters.homeType as string[] | undefined) ?? [];
      // Map raw PropertySubType spellings → dashboard keys the sold route accepts.
      // variantsForKeys() in the route uses these keys to expand back to all spellings.
      const mappedKeys = homeTypeRaw
        .map((spelling) => SUBTYPE_TO_DASHBOARD_KEY.get(spelling))
        .filter((k): k is string => k !== undefined);
      const compFilters: {
        minPrice?: number; maxPrice?: number;
        minBeds?: number; bedsExact?: boolean;
        minBaths?: number; bathsExact?: boolean;
        types?: string[];
      } = {};
      // Price band: only send a bound when it deviates from the slider's full range
      // (transaction-scoped, same config the active query uses) so default = no clause.
      const priceVal = universalFilters.price as [number, number] | undefined;
      if (priceVal) {
        const { min: pMin, max: pMax } = priceConfig(transactionMode);
        if (priceVal[0] > pMin) compFilters.minPrice = priceVal[0];
        if (priceVal[1] < pMax) compFilters.maxPrice = priceVal[1];
      }
      if (beds.n > 0) {
        compFilters.minBeds = beds.n;
        if (beds.exact) compFilters.bedsExact = true;
      }
      if (baths.n > 0) {
        compFilters.minBaths = baths.n;
        if (baths.exact) compFilters.bathsExact = true;
      }
      if (mappedKeys.length > 0) compFilters.types = [...new Set(mappedKeys)];

      // Comps-on-demand: when a subject anchor is set (the address you clicked "Comps"
      // on), define comps by the SUBJECT — same property type + a ±30% price band — not
      // by the terminal filters. This turns "every recent sold in view" into genuine
      // comparables: a 3-bed townhouse shows townhouses, not condos & mansions.
      if (searchPin?.comps) {
        compFilters.minBeds = undefined;
        compFilters.bedsExact = undefined;
        compFilters.minBaths = undefined;
        compFilters.bathsExact = undefined;
        compFilters.types = searchPin.types?.length ? searchPin.types : undefined;
        compFilters.minPrice = searchPin.minPrice || undefined;
        compFilters.maxPrice = searchPin.maxPrice || undefined;
      }

      // Comps must not depend on camera timing: while the fly-to is still in
      // transit the viewport hasn't reported yet (mapBounds null) and the old
      // region/empty fallback returned nothing until a manual pan. With a pin
      // anchor, query a ~zoom-14 box around it — the same few-km area the fly is
      // about to frame; the live viewport takes over on the next bounds report.
      const compBounds = mapBounds ?? (searchPin ? boundsAroundPoint(searchPin.lat, searchPin.lng) : null);

      // Fan out: comps (gated VOW route, sold and/or leased) + active (public Typesense),
      // whichever layers are lit, in parallel; then merge into one recency-sorted list.
      // Sold / leased comps come from sold_listings, which carries no description fields, so
      // they cannot honour a description filter. While one is active they are left out rather
      // than mixed in unfiltered under a "38 matches" heading they do not match.
      const describeOnly = DESCRIPTION_SEARCH_ENABLED && isDescriptionFilterActive(universalFilters);
      const [compRes, activeRes] = await Promise.all([
        plan.comps.length && !describeOnly
          ? fetchSoldComps({ mapBounds: compBounds, location, windowDays: soldWindowDays, limit: MAX_LISTINGS, kinds: plan.comps, filters: compFilters })
          : Promise.resolve({ docs: [] as ListingDocument[], count: 0, locked: false }),
        plan.active ? runActiveSearch() : Promise.resolve(null),
      ]);

      setSoldLocked(plan.comps.length > 0 && compRes.locked);
      setSoldCount(compRes.count);

      const sources: ListingDocument[][] = [];
      if (compRes.docs.length) sources.push(compRes.docs);
      if (activeRes) sources.push(activeRes.listings);
      const merged = mergeLayers(sources).slice(0, MAX_LISTINGS);

      setDescriptionSignalCounts(activeRes?.facetDistribution?.[DESCRIPTION_SIGNAL_FIELD] ?? null);

      const total = (activeRes?.totalFound ?? 0) + compRes.count;
      setSearchResult({ listings: merged, totalFound: total, page: 1, perPage: MAX_LISTINGS, processingTimeMs: activeRes?.processingTimeMs ?? 0 });
      setTotalCount(total);
    } catch (err) {
      console.error("[CommandCenter] Search error:", err);
      setError(err instanceof Error ? err.message : "Search service temporarily unavailable.");
      setSearchResult(null);
    } finally {
      setIsLoading(false);
    }
  }, [wantViewportScope, activeLayers, runActiveSearch, mapBounds, location, soldWindowDays, universalFilters, transactionMode, searchPin, setSoldLocked, setSoldCount, setSearchResult, setIsLoading, setError, setTotalCount, setDescriptionSignalCounts]);

  // Filters-panel pick counts: one count per pick, each the live active search plus that
  // pick's clause. Only while the panel is open (pickCountClauses is null otherwise) and
  // only when an active layer is lit — sold comps carry none of the pick fields. Debounced
  // so a slider drag in the panel settles before the counts are asked for.
  useEffect(() => {
    if (!pickCountClauses?.length || !queryPlan(activeLayers).active) {
      setPickCounts(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const base = activeSearchOptions();
      try {
        const found = await Promise.all(
          pickCountClauses.map((clause) =>
            searchListings({
              ...base,
              rawFilterBy: [base.rawFilterBy, clause].filter(Boolean).join(" && "),
              facetBy: undefined,
              countOnly: true,
            }).then((r) => r.totalFound)
          )
        );
        if (!cancelled) setPickCounts(Object.fromEntries(pickCountClauses.map((c, i) => [c, found[i]])));
      } catch {
        if (!cancelled) setPickCounts(null);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pickCountClauses, activeLayers, activeSearchOptions, setPickCounts]);

  // Drop any stale comps/search pin when the user navigates to a NEW area (location
  // change only — NOT on layer toggles, so the pin set alongside the Sold toggle in
  // comps-on-demand survives). The pin's own ✕ and the search-bar clear remove it too.
  useEffect(() => {
    exitComps();
  }, [location, exitComps]);

  // A fresh search (new area/persona/commute) should frame the whole zone first,
  // then let the user drill in — so clear the viewport box. Filters are excluded
  // on purpose: tweaking a filter re-queries in place at the current zoom.
  //
  // Skipped on the FIRST run, which is the mount — and mobile Back remounts this whole
  // page (see the note at the top of the file). Nulling the box there threw away the
  // viewport the user was searching in and forced a fresh report from AlphaMap; if they
  // returned to the LIST pane the map was display:none, its canvas measured 0×0, and
  // that report could never come — so the first-load hold below never released and the
  // ledger sat on "SCANNING MARKET DATA…" until the user bounced through Map and back.
  // Keeping the box makes the restore instant and independent of which pane is showing.
  // On a genuine cold start mapBounds is already null, so skipping the mount is a no-op.
  const boundsResetArmedRef = useRef(false);
  useEffect(() => {
    if (!boundsResetArmedRef.current) {
      boundsResetArmedRef.current = true;
      return;
    }
    setMapBounds(null);
  }, [location, activePersona, transactionMode, propertyClass, activeLayers, commute.enabled, commute.polygon, school.enabled, school.targetSchool, amenity.enabled, amenity.kind, amenity.maxKm, childCare.enabled, childCare.kind, childCare.maxKm, setMapBounds]);

  // Debounced re-search on persona/filter/location change
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(performSearch, 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [performSearch]);

  const listings = searchResult?.listings ?? [];
  // "View Selected" collapses both panes to the chosen subset (already loaded — no re-query);
  // the min-deal-grade filter (authed) further narrows list + map to the active-lens floor.
  const selectedScoped = showSelectedOnly ? listings.filter((l) => selectedIds.has(l.id)) : listings;
  // Grades from the SAME dealInputs the ledger rows render (published to the store by
  // LedgerPanel's batch). Without them this filter scored with no PRICE pillar and kept
  // pins the list would drop — map and list disagreeing about one floor.
  const displayed =
    isAuthed && minDealGrade
      ? selectedScoped.filter((l) => passesDealGrade(l, activePersona, minDealGrade, dealInputsById[l.id]))
      : selectedScoped;

  // Color precedence: an explicit "Color By" metric wins; else the School lens
  // shades by score; else the persona's default metric. The explicit metric also
  // dictates heat-column aggregation (count for Density, mean otherwise).
  const activeMetric = getMapMetric(colorMetricId);
  const mapColorConfig =
    activeMetric ?? (school.enabled ? schoolMapColor(school.level, school.system) : persona.mapColor);
  const heatAggregation = activeMetric?.heatAggregation ?? "mean";

  // Only blanket the panes with the VOW gate when the view is comp-only — if an active
  // (For Sale / For Rent) layer is also lit, its listings aren't gated and must stay visible.
  const compOnly = !activeLayers.has("forSale") && !activeLayers.has("forRent");
  const showSoldLock = soldLocked && compOnly;
  const soldLockMsg = `${totalCount.toLocaleString()} gated market record${totalCount === 1 ? "" : "s"} — sign in to view`;

  // Mobile-only list/map switch. The map is the default view on mobile; the list
  // (full-width card ledger) is one tap away. Desktop shows both panes, so the
  // control is md:hidden. The effect below nudges the map to resize whenever it's
  // shown — on first mount (map is the default) and when revealed from the list.
  //
  // Seeded from the module-scope `lastMobileView` (see the note at the top of the
  // file) so pressing Back from a listing returns to the pane the user actually
  // left, and written back through setMobileView so the next remount agrees.
  const [mobileView, setMobileViewState] = useState<"list" | "map">(lastMobileView);
  const setMobileView = useCallback((v: "list" | "map") => {
    lastMobileView = v;
    setMobileViewState(v);
  }, []);
  useEffect(() => {
    mapPaneVisibleRef.current = !isMobile || mobileView === "map";
  }, [isMobile, mobileView]);
  useEffect(() => {
    if (mobileView !== "map") return;
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    return () => clearTimeout(t);
  }, [mobileView]);

  return (
    <div className="flex h-app flex-col overflow-hidden bg-slate-950">
      <TopCommandBar className="shrink-0" />

      <div className="flex min-h-0 flex-1">
        {/* Map — fills remaining width. Hidden on mobile (<md): the terminal's
            desktop split crushed the ledger into ~390px (audit C4), so mobile
            shows the full-width card ledger instead. A map/list toggle is a
            follow-up. */}
        {/* The map BASEMAP + deck.gl overlays are tuned dark (kept dark in both
            themes). The control DECK (rail / mode-dock / HUD) is wrapped in a `dark`
            scope so it stays dark-on-dark, but AlphaMap's listing popups + hover
            tooltips sit OUTSIDE that scope, so they follow the theme — light content
            cards over the dark map. */}
        <div className={cn("min-w-0 flex-1 flex-col bg-slate-950 md:flex", mobileView === "map" ? "flex" : "hidden")}>
          {/* The §6.3(i)/(k) reliability + bona-fide notice is NOT shown on the
              mobile MAP view (owner decision 2026-07-06 — it crowded the map UI).
              It still renders on this page via the LedgerPanel footer (desktop
              always; phones in list view). Compliance audit R9/R11 flagged this
              notice as mandatory on IDX pages — do not remove that ledger-footer
              instance too. */}
          {/* Phone-only, IN-FLOW active-mode chips (one-tap exits). Lives above the
              map on purpose: absolute banners over the map kept colliding with the
              legend HUD, burying the exit affordance (the "stuck in a mode" bug). */}
          <ActiveLensBar />
          <div className="relative min-h-0 flex-1">
            <AlphaMap
              properties={displayed}
              colorConfig={mapColorConfig}
              heatAggregation={heatAggregation}
              onSelectProperty={openListing}
              currentSearchQuery={`${activePersona}:${location}`}
              scopeToViewport={wantViewportScope}
              className="h-full w-full"
            />
            {/* Instrument Deck — dark control surface layered over the dark map. The
                `dark` scope (display:contents = no layout box) keeps the rail / drawer /
                mode-dock / HUD dark-styled even when the terminal is in light mode. */}
            <div className="dark" style={{ display: "contents" }}>
              <MapControlRail />
              <MapDrawer />
              <MapModeDock />
              <MapTimeline />
              {/* Phone (<sm) lens chip, over the color legend it drives. It used to be its
                  own "Lens" row above the map; the header keeps it from sm up. */}
              {phoneLens && (
                <div className="absolute left-2 top-2.5 z-20 sm:hidden">
                  <PersonaLens persona={activePersona} onChange={setActivePersona} short chip />
                </div>
              )}
              <MapStatusHUD
                count={displayed.length}
                total={totalCount}
                colorConfig={mapColorConfig}
                metricDef={activeMetric}
                commuteActive={commute.enabled}
                belowLens={phoneLens}
              />
              {/* Mobile-only entry point to the rail tools (Schools, Compare, etc.),
                  which are otherwise desktop-only via MapControlRail/MapDrawer. */}
              <MobileMapTools />
              {/* Tells the user their place filter is hiding listings that are on screen,
                  and clears it in one tap. Self-hides the moment nothing is hidden. */}
              <LocationBoundsNotice />
              {/* Save the current custom area as a Market Bubble. Self-hides when no
                  draw / commute / school filter is active. */}
              <div className="pointer-events-auto absolute right-3 top-3 z-30">
                <SaveBubbleButton />
              </div>
            </div>
            {showSoldLock && <VowGateOverlay message={soldLockMsg} />}
          </div>
        </div>

        {/* Drag handle — resize the ledger (desktop only) */}
        <div
          onMouseDown={startResize}
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize"
          className="group relative hidden w-1.5 shrink-0 cursor-col-resize bg-slate-800 transition-colors hover:bg-cyan-500/60 md:block"
        >
          {/* Wider invisible hit area for easier grabbing */}
          <div className="absolute inset-y-0 -left-2 -right-2" />
        </div>

        {/* Ledger — full-width on mobile (hidden when the map view is active),
            user-resizable width on desktop where both panes always show. */}
        <div
          className={cn(
            "relative w-full shrink-0 flex-col bg-slate-950 md:flex md:w-[var(--ledger-w)]",
            mobileView === "map" ? "hidden" : "flex"
          )}
          style={{ "--ledger-w": `${ledgerWidth}px` } as React.CSSProperties}
        >
          <LedgerPanel className="flex-1 min-h-0" />
          {showSoldLock && <VowGateOverlay message={soldLockMsg} />}
        </div>
      </div>

      {/* Mobile-only list/map toggle — one tap between the default map and the
          full-width list ledger. Desktop shows both panes, so it's md:hidden.
          Right-anchored and text-only (2026-12-04): the map tools launcher on the left
          is now labelled "Schools & commute" and would collide with a centered toggle. */}
      <div
        className="fixed right-3 z-40 flex overflow-hidden rounded-full border border-slate-700 bg-slate-900/95 shadow-lg backdrop-blur md:hidden"
        style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
      >
        {(["list", "map"] as const).map((v) => {
          return (
            <button
              key={v}
              type="button"
              onClick={() => setMobileView(v)}
              aria-pressed={mobileView === v}
              className={cn(
                "flex min-h-[40px] items-center px-4 py-2 text-sm font-semibold capitalize transition-colors",
                mobileView === v ? "bg-cyan-500 text-slate-950" : "text-slate-300"
              )}
            >
              {v}
            </button>
          );
        })}
      </div>

      {/* Desktop-only interim Quick Look (zero-fetch preview). On mobile, clicks
          route straight to /properties/[id] (useOpenListing), so this never mounts;
          the !isMobile guard also unmounts it cleanly on a resize down to phone. */}
      {selectedProperty && !isMobile && (
        <QuickLookPanel
          key={selectedProperty.id}
          property={selectedProperty}
          onClose={() => setIsTerminalOpen(false)}
        />
      )}

      <MapCommandPalette />
    </div>
  );
}

export default function PropertiesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-app items-center justify-center bg-slate-950">
          <div className="text-center">
            <Loader2 className="mx-auto mb-4 h-8 w-8 animate-spin text-cyan-600 dark:text-cyan-400" />
            <p className="text-slate-400">Initializing map…</p>
          </div>
        </div>
      }
    >
      <CommandCenterContent />
    </Suspense>
  );
}
