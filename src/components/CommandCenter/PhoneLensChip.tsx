"use client";

/**
 * PhoneLensChip — the phone (<sm) persona lens, top-left of the map over the legend.
 *
 * WHY (2026-12-04, owner review): the lens is residential-sale only, so on Rent, a
 * Sold/De-listed-only map or Commercial it used to vanish, and the control seemed to
 * come and go at random. It now stays put: off the for-sale layer it greys out, and a
 * tap says why and offers the one-tap way back (Buy · For sale · Residential).
 */

import { Home, Info } from "lucide-react";
import { Popover } from "@/components/ui/popover";
import PersonaLens from "@/components/dashboard/PersonaLens";
import { useCommandCenterStore } from "@/lib/stores/commandCenterStore";
import { isInvestorLayerActive } from "@/lib/filters/fundamentals";
import { lensLayers } from "@/lib/sold/layers";

export default function PhoneLensChip() {
  const activePersona = useCommandCenterStore((s) => s.activePersona);
  const setActivePersona = useCommandCenterStore((s) => s.setActivePersona);
  const activeLayers = useCommandCenterStore((s) => s.activeLayers);
  const setActiveLayers = useCommandCenterStore((s) => s.setActiveLayers);
  const transactionMode = useCommandCenterStore((s) => s.transactionMode);
  const propertyClass = useCommandCenterStore((s) => s.propertyClass);
  const setPropertyClass = useCommandCenterStore((s) => s.setPropertyClass);

  // Same gate as TopCommandBar and FilterBar: a live for-sale residential layer.
  const on =
    (activeLayers.has("forSale") || activeLayers.has("forRent")) && isInvestorLayerActive(transactionMode, propertyClass);
  if (on) return <PersonaLens persona={activePersona} onChange={setActivePersona} short chip />;

  const trigger = (
    <span
      aria-label="Lens off: for-sale homes only"
      className="terminal-font flex min-h-[36px] cursor-pointer items-center gap-1.5 border border-dashed border-border bg-card/85 px-2.5 py-1.5 text-muted-foreground"
    >
      <Home className="h-3.5 w-3.5 shrink-0" />
      <span className="text-[11px] font-semibold uppercase tracking-[0.15em]">Lens: for-sale only</span>
      <Info className="h-3.5 w-3.5 shrink-0" />
    </span>
  );

  return (
    <Popover trigger={trigger} className="w-72 p-3.5">
      {(close) => (
        <div role="dialog" aria-label="Why the lens is off" className="flex flex-col gap-2.5">
          <p className="text-sm font-semibold text-foreground">The lens ranks homes for sale</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Homebuyer, Cashflow, Flipper and Builder score asking prices against rents, yields and resale.
            Rentals, sold, leased and commercial listings don&apos;t carry those numbers.
          </p>
          <button
            type="button"
            onClick={() => {
              if (propertyClass !== "residential") setPropertyClass("residential");
              setActiveLayers(lensLayers(activeLayers));
              close();
            }}
            className="terminal-font min-h-[44px] bg-foreground text-xs font-semibold uppercase tracking-wider text-background"
          >
            Show homes for sale
          </button>
        </div>
      )}
    </Popover>
  );
}
