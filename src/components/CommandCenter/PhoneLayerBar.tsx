"use client";

/**
 * PhoneLayerBar — the phone (<md) listing-status controls: a Buy | Rent switch and one
 * status menu, in place of the five LayerChips.
 *
 * WHY (2026-12-04, owner review on a phone): the five-chip row ran off the screen edge
 * ("DE-" cut off), and it mixed two choices — buy or rent, on the market or closed — in
 * one row. The switch picks the side; the menu ticks that side's layers. Layers stay
 * multi-select (For Sale + Sold on one map still works), and the comp window
 * (SoldWindowDropdown) moves into the menu, so the row never grows. Desktop keeps the chips.
 */

import React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover } from "@/components/ui/popover";
import { useCommandCenterStore } from "@/lib/stores/commandCenterStore";
import { SIDE_LAYERS, layerSide, switchSide, type LayerKey, type LayerSide } from "@/lib/sold/layers";
import SoldWindowDropdown from "./SoldWindowDropdown";

const LABEL = "text-[11px] font-semibold uppercase tracking-wider";

const META: Record<LayerKey, { label: string; sub: string }> = {
  forSale: { label: "For sale", sub: "On the market now" },
  sold: { label: "Sold", sub: "Sold prices" },
  forRent: { label: "For rent", sub: "On the market now" },
  leased: { label: "Leased", sub: "Leased prices" },
  delisted: { label: "De-listed", sub: "Pulled without a sale or lease" },
};

const SIDES: { side: LayerSide; label: string }[] = [
  { side: "buy", label: "Buy" },
  { side: "rent", label: "Rent" },
];

export default function PhoneLayerBar({ showWindow }: { showWindow: boolean }) {
  const activeLayers = useCommandCenterStore((s) => s.activeLayers);
  const toggleLayer = useCommandCenterStore((s) => s.toggleLayer);
  const setActiveLayers = useCommandCenterStore((s) => s.setActiveLayers);
  const side = layerSide(activeLayers);
  const lit = SIDE_LAYERS[side].filter((k) => activeLayers.has(k));
  const summary = lit.length > 0 ? lit.map((k) => META[k].label).join(" + ") : "Status";

  const trigger = (
    <span
      className={cn(
        LABEL,
        "flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-1.5 border border-emerald-500/40 bg-emerald-500/10 px-3 text-emerald-700 dark:text-emerald-300"
      )}
    >
      <span className="truncate">{summary}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
    </span>
  );

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div role="group" aria-label="Buy or rent" className="flex shrink-0 divide-x divide-border border border-border bg-card">
        {SIDES.map(({ side: s, label }) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            onClick={() => setActiveLayers(switchSide(activeLayers, s))}
            className={cn(
              LABEL,
              "min-h-[40px] px-3 transition-colors",
              side === s ? "bg-foreground text-background" : "text-muted-foreground active:bg-muted"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-w-0 flex-1 [&>div]:w-full">
        <Popover trigger={trigger} className="w-64 p-1">
          <div role="group" aria-label="Listing status">
            {SIDE_LAYERS[side].map((key) => {
              const on = activeLayers.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  onClick={() => toggleLayer(key)}
                  className={cn(
                    "flex min-h-[48px] w-full items-center gap-3 px-3 py-2 text-left transition-colors",
                    on ? "bg-emerald-500/10" : "hover:bg-muted"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center border",
                      on ? "border-emerald-600 bg-emerald-600 text-white" : "border-border"
                    )}
                  >
                    {on && <Check className="h-3 w-3" />}
                  </span>
                  <span className="flex flex-col">
                    <span className="text-sm font-semibold text-foreground">{META[key].label}</span>
                    <span className="text-xs text-muted-foreground">{META[key].sub}</span>
                  </span>
                </button>
              );
            })}
            {showWindow && (
              <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
                <span className="text-xs text-muted-foreground">Window</span>
                <SoldWindowDropdown />
              </div>
            )}
          </div>
        </Popover>
      </div>
    </div>
  );
}
