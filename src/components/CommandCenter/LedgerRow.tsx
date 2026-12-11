/**
 * LedgerRow — persona-driven property row. Columns come from PERSONA_CONFIG.
 */

"use client";

import { useState } from "react";
import { Check, Crosshair } from "lucide-react";
import WatchHeart from "@/components/watchlist/WatchHeart";
import { cn, formatPrice } from "@/lib/utils";
import { useCommandCenterStore, MAX_SELECTED } from "@/lib/stores/commandCenterStore";
import type { ListingDocument } from "@/lib/typesense/client";
import { compsAnchorForListing } from "@/lib/comps/compsAnchor";
import CompsPopover from "./CompsPopover";
import type { SalePriceEstimate } from "@/lib/avm/salePrice";
import type { ColumnDef } from "@/lib/personas/personaConfig";
import { getAlphaFlag, ALPHA_FLAG_CLASS } from "@/lib/personas/getAlphaFlag";
import { monthlyCashflow } from "@/lib/metrics/liveCashflow";
import { dealScoreFromDocument, type DealInputs } from "@/lib/dealScore/fromListingDocument";
import { DealScoreGradePill } from "@/components/Property/DealScoreCard";
import { ListingThumbnail } from "@/components/listing/ListingThumbnail";
import ListingCardBody from "./ListingCardBody";
import { carryFor } from "./columnSort";
import { capRateOrNull, grossYieldOrNull } from "@/lib/metrics/sanityBand";
import {
  rentTierConfidence, rentTierExplainer, rentWithheldExplainer,
  rentSpreadTooWide, readRentDispersion,
} from "@/lib/metrics/rentTier";
import type { CohortRanker } from "./cohortPercentiles";
import { shownCut } from "@/lib/listings/plausibleCuts";
import { knownListingDays, knownMarketDays } from "@/lib/listings/listingCardData";

interface LedgerRowProps {
  property: ListingDocument;
  columns: ColumnDef[];
  /** Desktop column grid: the width-fitted subset actually rendered as cells.
   *  Falls back to `columns` when omitted. Mobile (compact) ignores this and
   *  renders every analytical column as a chip. */
  visibleColumns?: ColumnDef[];
  onClick: () => void;
  isSelected?: boolean;
  isHovered?: boolean;
  onHoverChange?: (hovered: boolean) => void;
  /** Whether this row is part of the multi-select set. */
  isChecked?: boolean;
  /** Toggle this row's membership in the multi-select set. */
  onToggleSelect?: () => void;
  /** Signed-in? Gates VOW-derived row metrics (True DOM, distress flags, deal score) for anon (§6.2(f)). */
  isAuthed?: boolean;
  /** The single Estimated Sale Price (list-anchored, AVM fallback), batched by the panel
   *  for authed users. Undefined for anon / comps → the "likely close" line is omitted. */
  salePrice?: SalePriceEstimate | null;
  /** VOW-derived Deal Score inputs (AVM + expected close + ratio). Without these the
   *  PRICE pillar is absent and the Homebuyer grade is withheld rather than inflated. */
  dealInputs?: DealInputs | null;
  /** Card mode for narrow panels (audit C4): render only the photo + address
   *  card, dropping the fixed numeric columns that would starve the price. */
  compact?: boolean;
  /** Ranks a numeric cell within the current result set → "P88" tag (#1). */
  ranker?: CohortRanker;
}

function alignClass(a: ColumnDef["align"]) {
  return a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left";
}

/** Days the stitched True DOM must exceed the board's shown DOM before we treat
 *  the listing as relisted and strike the (reset) shown figure (#4). */
const RELIST_GAP_DAYS = 14;

/** Subtle "position in the current results" tag appended to a numeric cell (#1). */
function PctTag({ p }: { p: number | null | undefined }) {
  if (p == null) return null;
  return (
    <span className="ml-1 text-[9px] font-normal text-muted-foreground" title={`${p}th percentile of current results`}>
      P{p}
    </span>
  );
}

/**
 * AlphaFlagBadge — the persona "alpha" badge (NEW / SUITE POTENTIAL / DENSITY
 * READY …) or `null` when the listing has none. Single source for the badge so
 * the desktop alphaFlag column, the mobile chip, and the address fold-in (shown
 * when the alphaFlag column is squeezed out at narrow widths) can't drift.
 */
function AlphaFlagBadge({ doc, isAuthed }: { doc: ListingDocument; isAuthed: boolean }) {
  const flag = getAlphaFlag(doc, isAuthed);
  if (flag.variant === "none") return null;
  return (
    <span className={cn("inline-block rounded-none border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider", ALPHA_FLAG_CLASS[flag.variant])}>
      {flag.label}
    </span>
  );
}

/**
 * ColumnValue — the bare, colored value for a numeric/text column. Shared by the
 * desktop Cell (fixed-width column) and the mobile MetricChip (labeled card chip)
 * so the formatting + color rules live in ONE place and can't drift.
 * (address + alphaFlag are structural and handled by their own renderers.)
 */
function ColumnValue({ doc, col, isAuthed, ranker }: { doc: ListingDocument; col: ColumnDef; isAuthed: boolean; ranker?: CohortRanker }) {
  // The reader's own financing, so the cashflow cell answers for THEIR mortgage
  // rather than the ETL's baked 80% LTV / 4.04% / 30yr.
  const financing = useCommandCenterStore((s) => s.filters);
  switch (col.type) {
    case "trueDom": {
      // True DOM is relist-corrected (VOW-derived) — gated for anon (§6.2(f)).
      if (!isAuthed)
        return (
          <span className="text-muted-foreground" title="Sign in to view True DOM">
            🔒
          </span>
        );
      const shown = knownListingDays(doc) ?? doc.DaysOnMarket ?? null;
      const dom = knownMarketDays(doc) ?? doc.DaysOnMarket ?? 0;
      const color = dom > 90 ? "text-rose-700 dark:text-rose-400" : dom > 45 ? "text-cyan-700 dark:text-cyan-400" : dom >= 14 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground";
      // Relisted: the board reset the clock. Strike the shown figure, keep True DOM (#4).
      const relisted = doc.TrueDom != null && shown != null && doc.TrueDom - shown >= RELIST_GAP_DAYS;
      return (
        <span
          className={cn(color, "text-[13px] font-bold")}
          title={relisted ? `Board shows ${shown}d — relisted; True DOM is ${dom}d` : undefined}
        >
          {relisted && <span className="mr-1 font-normal text-muted-foreground line-through">{shown}d</span>}
          {dom}d
          <PctTag p={ranker?.("trueDom", dom)} />
        </span>
      );
    }
    case "capRate": {
      const v = capRateOrNull(doc.cap_rate_est);
      // An AREA-grade rent (city / city_family / county rungs) carries 13-15% median
      // error against 5.6% for a neighbourhood comp, and that amplifies through NOI.
      // Show it as approximate and drop the percentile rank — ranking a cohort on a
      // number that loose reads as precision the figure does not have.
      const conf = rentTierConfidence(
        doc.rent_match_tier,
        readRentDispersion(doc.rent_dispersion),
        readRentDispersion(doc.rent_disagreement),
      );
      // 'wide' (150): a close cohort answered, but its own rents disagree past
      // RENT_DISPERSION_CEILING — 18% of those are more than 50% wrong. Withhold rather
      // than dim. A dimmed number still sorts and still anchors; an em dash does not.
      // Only 'wide'. A missing rung keeps its existing treatment — see rentSpreadTooWide.
      if (rentSpreadTooWide(conf)) {
        return (
          <span className="text-muted-foreground" title={rentWithheldExplainer(conf) ?? undefined}>
            —
          </span>
        );
      }
      const area = conf === "area";
      return (
        <span
          className={area ? "text-cyan-700/70 dark:text-cyan-400/70" : "text-cyan-700 dark:text-cyan-400"}
          title={area ? rentTierExplainer(doc.rent_match_tier) ?? undefined : undefined}
        >
          {v != null ? `${area ? "≈" : ""}${v.toFixed(1)}%` : "—"}
          {v != null && !area && <PctTag p={ranker?.("capRate", v)} />}
        </span>
      );
    }
    case "yield": {
      // gross_yield_est is already a PERCENT — no ×100 (that was for the old fraction targetGrossYield).
      const v = grossYieldOrNull(doc.gross_yield_est);
      return (
        <span className="text-cyan-700 dark:text-cyan-400">
          {v != null ? `${v.toFixed(1)}%` : "—"}
          {v != null && <PctTag p={ranker?.("yield", v)} />}
        </span>
      );
    }
    case "cashflow": {
      // Derived per reader — see src/lib/metrics/liveCashflow.ts. Null means no rent
      // comp, which is NOT zero: showing 0 would sort a listing we cannot underwrite
      // between the ones that lose money and the ones that make it.
      const v = monthlyCashflow({ listPrice: doc.ListPrice, capRatePct: doc.cap_rate_est }, financing);
      if (v == null) return <span className="text-muted-foreground">—</span>;
      const cfConf = rentTierConfidence(
        doc.rent_match_tier,
        readRentDispersion(doc.rent_dispersion),
        readRentDispersion(doc.rent_disagreement),
      );
      // Cashflow is the cap rate with leverage on top, so an unreliable rent reaches it
      // amplified. Withheld on the same test, for the same reason.
      if (rentSpreadTooWide(cfConf)) {
        return (
          <span className="text-muted-foreground" title={rentWithheldExplainer(cfConf) ?? undefined}>
            —
          </span>
        );
      }
      const area = cfConf === "area";
      return (
        <span
          className={cn(
            "font-medium",
            v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400",
            area && "opacity-70"
          )}
          title={
            area
              ? rentTierExplainer(doc.rent_match_tier) ?? undefined
              : `At ${financing.downPaymentPct}% down, ${financing.interestRatePct}% over ${financing.amortYears} years`
          }
        >
          {v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString()}
          <span className="text-[9px] text-muted-foreground">/mo</span>
        </span>
      );
    }
    case "carryCost": {
      const v = carryFor(doc);
      return (
        <span className="text-cyan-700 dark:text-cyan-400">
          ${v.toLocaleString()}
          <span className="text-[9px] text-muted-foreground">/mo</span>
          <PctTag p={ranker?.("carryCost", v)} />
        </span>
      );
    }
    case "priceDrop": {
      const cut = shownCut(doc.TotalPriceDrop, doc.ListPrice);
      return (
        <span className={cn("text-[13px]", cut > 0 ? "font-bold text-rose-700 dark:text-rose-400" : "text-muted-foreground")}>
          {cut > 0 ? `-$${cut.toLocaleString()}` : "—"}
          {cut > 0 ? <PctTag p={ranker?.("priceDrop", cut)} /> : null}
        </span>
      );
    }
    case "suite":
      return (
        <span className="text-blue-700 dark:text-blue-300">
          {doc.SuiteStatus === "EXISTING_SUITE" ? "EXISTING" : doc.SuiteStatus === "POTENTIAL_CANDIDATE" ? "CANDIDATE" : "—"}
        </span>
      );
    case "lotDims": {
      const w = doc.LotWidth ?? doc.lot_width_ft;
      const d = doc.LotDepth ?? doc.lot_depth_ft;
      return <span className="text-foreground">{w ? `${w}′×${d ?? "?"}′` : "—"}</span>;
    }
    case "zoning":
      return <span className={doc.multiplex_by_right ? "text-cyan-700 dark:text-cyan-400" : "text-foreground"}>{doc.zoning_designation || "—"}</span>;
    case "density":
      return <span className={doc.is_density_ready ? "text-cyan-700 dark:text-cyan-400" : "text-muted-foreground"}>{doc.is_density_ready ? "YES" : "—"}</span>;
    default:
      return null;
  }
}

/** The single Estimated Sale Price ("likely close") line — list-anchored where we can,
 *  AVM fallback. VOW-gated: the panel only fetches it for authed users, so anon rows never
 *  receive `salePrice` and this renders nothing. */
function SaleLine({ salePrice }: { salePrice?: SalePriceEstimate | null }) {
  if (!salePrice || !(salePrice.value > 0)) return null;
  const d = salePrice.deltaVsAskPct;
  const tag =
    d != null && d < -0.001
      ? `${(Math.abs(d) * 100).toFixed(1)}% under ask`
      : d != null && d > 0.001
        ? `${(d * 100).toFixed(1)}% over ask`
        : "near ask";
  return (
    <p
      className="mt-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300/90"
      title="Estimated sale price — what this home is likely to close at"
    >
      ≈ {formatPrice(salePrice.value)} <span className="text-emerald-700 dark:text-emerald-400/70">likely close</span>
      <span className="text-muted-foreground"> · {tag}</span>
    </p>
  );
}

/** Desktop column cell — value at the persona's fixed width + alignment. */
function Cell({ doc, col, isAuthed, alphaInline, salePrice, ranker }: { doc: ListingDocument; col: ColumnDef; isAuthed: boolean; alphaInline?: boolean; salePrice?: SalePriceEstimate | null; ranker?: CohortRanker }) {
  if (col.type === "address")
    return (
      <div className={cn("min-w-0", col.width)}>
        {/* When the alphaFlag column is squeezed out at narrow widths, fold its
            badge in here so the moat signal is never lost (CLAUDE.md §10). */}
        {alphaInline && (
          <div className="mb-1 empty:hidden">
            <AlphaFlagBadge doc={doc} isAuthed={isAuthed} />
          </div>
        )}
        <ListingCardBody doc={doc} />
        <SaleLine salePrice={salePrice} />
      </div>
    );
  if (col.type === "alphaFlag") {
    const flag = getAlphaFlag(doc, isAuthed);
    return (
      <div className={cn("shrink-0", col.width, alignClass(col.align))}>
        {flag.variant === "none" ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <span className={cn("inline-block rounded-none border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider", ALPHA_FLAG_CLASS[flag.variant])}>
            {flag.label}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className={cn("shrink-0 text-xs font-mono", col.width, alignClass(col.align))}>
      <ColumnValue doc={doc} col={col} isAuthed={isAuthed} ranker={ranker} />
    </div>
  );
}

/**
 * MetricChip — mobile/compact card chip carrying a persona shadow-data metric
 * (e.g. "CAP 6.2%", "DOM 142d", "DROP -$40k"). Self-labels because the column
 * headers are hidden in card mode. This is what keeps the moat visible on mobile.
 */
function MetricChip({ doc, col, isAuthed, ranker }: { doc: ListingDocument; col: ColumnDef; isAuthed: boolean; ranker?: CohortRanker }) {
  if (col.type === "alphaFlag") return <AlphaFlagBadge doc={doc} isAuthed={isAuthed} />;
  return (
    <span className="inline-flex items-baseline gap-1 rounded-sm bg-muted/50 px-1.5 py-0.5 font-mono text-xs">
      <span className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{col.header}</span>
      <ColumnValue doc={doc} col={col} isAuthed={isAuthed} ranker={ranker} />
    </span>
  );
}

export default function LedgerRow({ property, columns, visibleColumns, salePrice, dealInputs, onClick, isSelected, isHovered, onHoverChange, isChecked, onToggleSelect, isAuthed = false, compact = false, ranker }: LedgerRowProps) {
  const src = property.thumbnailUrl || property.primaryImageUrl;
  // Grade for the active lens, so the row matches what the detail card opens on.
  const activePersona = useCommandCenterStore((s) => s.activePersona);
  const deal = dealScoreFromDocument(property, dealInputs, activePersona);
  // Comps peek: hover reveals a Comps button; clicking opens an inline popover. "See all"
  // escalates to the full map comps view (enterComps) — same anchor as every entry point.
  const enterComps = useCommandCenterStore((s) => s.enterComps);
  const setFlyTo = useCommandCenterStore((s) => s.setFlyTo);
  const [compsOpen, setCompsOpen] = useState(false);
  const seeAllComps = () => {
    const anchor = compsAnchorForListing(property);
    if (!anchor) return;
    setFlyTo({ lat: anchor.lat, lng: anchor.lng, zoom: 14 });
    enterComps(anchor);
    setCompsOpen(false);
  };
  // Block adding once the Compare basket is full (MAX_SELECTED). Removing an
  // already-checked row always stays enabled so the user can swap one out.
  const selectionFull = useCommandCenterStore((s) => s.selectedIds.size >= MAX_SELECTED);
  const selectDisabled = selectionFull && !isChecked;
  // Compact (mobile / narrow panel): render the address card PLUS a wrapping strip
  // of persona shadow-data chips. Dropping the columns entirely (audit C4) also hid
  // the moat on mobile — chips put the differentiating numbers back without crushing
  // the price, since they flow vertically instead of as fixed-width columns.
  const analyticalColumns = columns.filter((c) => c.type !== "address");
  // Desktop: render the width-fitted subset as columns. If the alphaFlag column
  // got squeezed out, fold its badge into the address card so it stays visible.
  const desktopColumns = visibleColumns ?? columns;
  const foldAlpha =
    columns.some((c) => c.type === "alphaFlag") && !desktopColumns.some((c) => c.type === "alphaFlag");

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      className={cn(
        "group relative flex cursor-pointer items-center gap-3 border-b border-border/50 px-3 py-2.5 transition-colors hover:bg-muted/50",
        isHovered && !isSelected && "bg-muted/50 ring-1 ring-inset ring-cyan-500/40",
        isSelected && "border-l-2 border-l-cyan-500 bg-cyan-900/20",
        isChecked && !isSelected && "bg-cyan-900/10"
      )}
    >
      {/* Comps peek — trigger pinned to the row's BOTTOM-RIGHT (the Alpha flag is
          vertically centred, so this corner is clear), popover opens below-right. */}
      {!compact && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCompsOpen((o) => !o);
            }}
            title="Recent comparable sales near this home"
            aria-label="Show comparable sales"
            className={cn(
              "absolute bottom-1.5 right-2 z-20 items-center gap-1 border border-cyan-500/40 bg-card/95 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300 transition-colors hover:bg-cyan-500/20",
              compsOpen ? "flex" : "hidden group-hover:flex"
            )}
          >
            <Crosshair className="h-3 w-3" />
            Comparable sales
          </button>
          {compsOpen && (
            <div className="absolute right-2 top-full z-30 mt-1" onClick={(e) => e.stopPropagation()}>
              <CompsPopover listing={property} onClose={() => setCompsOpen(false)} onSeeAll={seeAllComps} />
            </div>
          )}
        </>
      )}
      {/* Multi-select checkbox */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (selectDisabled) return;
          onToggleSelect?.();
        }}
        disabled={selectDisabled}
        aria-label={
          selectDisabled
            ? `Compare limit of ${MAX_SELECTED} reached`
            : isChecked
            ? "Remove from selection"
            : "Add to selection"
        }
        aria-pressed={isChecked}
        title={selectDisabled ? `Compare holds up to ${MAX_SELECTED} — remove one to add another` : undefined}
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-none border transition-colors",
          isChecked
            ? "border-cyan-500 bg-cyan-500 text-slate-950"
            : selectDisabled
            ? "cursor-not-allowed border-border text-transparent opacity-40"
            : "border-border text-transparent hover:border-cyan-400"
        )}
      >
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </button>

      {/* Thumbnail + overlays (DealScore pill, save heart). The outer wrapper
          is `relative` so the absolute children position against this box;
          ListingThumbnail fills it via `absolute inset-0`. Sized ~4:3 landscape;
          stays under the text block's height so the row doesn't grow, and the
          source (TRREB ~240px variant) stays sharp at this scale. */}
      <div className="relative h-28 w-36 shrink-0 overflow-hidden rounded-sm">
        <ListingThumbnail
          src={src}
          alt={property.UnparsedAddress || "Property"}
          className="absolute inset-0"
          sizes="144px"
        />
        {deal.score !== null && isAuthed && (
          <DealScoreGradePill
            score={deal.score}
            grade={deal.grade}
            className="absolute left-1 top-1 z-10 backdrop-blur-sm"
          />
        )}
        <WatchHeart
          item={{ listing_key: property.id, address: property.UnparsedAddress, city: property.City, thumb: src, list_price: property.ListPrice, status: property.Status }}
          className="absolute right-1 top-1 z-10 rounded-none bg-card/70 p-1 transition-colors hover:bg-card"
          iconClassName="h-3.5 w-3.5 text-muted-foreground"
        />
      </div>

      {compact ? (
        <div className="min-w-0 flex-1">
          <ListingCardBody doc={property} />
          <SaleLine salePrice={salePrice} />
          {analyticalColumns.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {analyticalColumns.map((col) => (
                <MetricChip key={col.type} doc={property} col={col} isAuthed={isAuthed} ranker={ranker} />
              ))}
            </div>
          )}
        </div>
      ) : (
        desktopColumns.map((col) => (
          <Cell
            key={col.type}
            doc={property}
            col={col}
            isAuthed={isAuthed}
            alphaInline={col.type === "address" && foldAlpha}
            salePrice={col.type === "address" ? salePrice : undefined}
            ranker={ranker}
          />
        ))
      )}
    </div>
  );
}
