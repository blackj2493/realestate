"use client";

import type { ReactNode } from "react";
import type { WatchlistRollup } from "@/lib/watchlist/useWatchlistSnapshot";
import type { PersonaType } from "@/lib/personas/personaConfig";
import InfoDot from "@/components/ui/InfoDot";
import { Readout, ReadoutCell } from "@/components/daylight/primitives";

function compactPrice(n: number): string {
  if (n >= 1_000_000) return `$${(Math.round((n / 1_000_000) * 100) / 100).toString()}M`;
  if (n >= 1_000) return `$${Math.round(n / 1000)}K`;
  return `$${Math.round(n)}`;
}

/** Personas that buy to rent or resell: they read yield and the deal score. */
const INVESTOR: ReadonlySet<PersonaType> = new Set<PersonaType>(["cashflow", "flippers", "builders"]);

type Tile = { key: string; label: ReactNode; value: string; tone?: "up" | "sig" };

/**
 * At-a-glance characterization of the saved homes STILL FOR SALE — what you're watching,
 * not a portfolio of holdings. No sum metrics (you're not buying all of them).
 *
 * The tiles follow the persona. A homebuyer reads how many are for sale, their prices,
 * and what moved; cap rate and deal score are investor numbers and only investors see
 * them. A tile with no value is left out rather than shown as "—" (owner feedback
 * 2026-12-11: an empty "Best deal score" read as broken).
 */
export default function WatchlistSummary({ rollup, persona }: { rollup: WatchlistRollup; persona: PersonaType }) {
  if (rollup.forSale === 0) return null;

  const range =
    rollup.minPrice == null || rollup.maxPrice == null
      ? null
      : rollup.minPrice === rollup.maxPrice
        ? compactPrice(rollup.minPrice)
        : `${compactPrice(rollup.minPrice)}–${compactPrice(rollup.maxPrice)}`;

  const tiles: Tile[] = [{ key: "forSale", label: "For sale", value: rollup.forSale.toLocaleString() }];
  if (range) tiles.push({ key: "range", label: "Price range", value: range });

  if (INVESTOR.has(persona)) {
    if (rollup.avgCapRate != null) {
      tiles.push({
        key: "cap",
        label: (
          <>
            Avg cap rate
            <InfoDot term="capRate" />
          </>
        ),
        value: `${rollup.avgCapRate.toFixed(1)}%`,
        tone: "up",
      });
    }
    if (rollup.bestDeal) {
      tiles.push({ key: "deal", label: "Best deal score", value: `${rollup.bestDeal.grade} · ${rollup.bestDeal.score}`, tone: "sig" });
    }
  }
  const moves: Tile[] = [
    { key: "drops", label: "Price drops", value: rollup.priceDrops.toLocaleString(), tone: rollup.priceDrops > 0 ? "up" : undefined },
    { key: "stale", label: "Going stale", value: rollup.goingStale.toLocaleString() },
  ];
  for (const m of moves) if (tiles.length < 4) tiles.push(m);

  return (
    <Readout cols={tiles.length === 3 ? 3 : 4}>
      {tiles.map((t) => (
        <ReadoutCell key={t.key} label={t.label} value={t.value} tone={t.tone} />
      ))}
    </Readout>
  );
}
