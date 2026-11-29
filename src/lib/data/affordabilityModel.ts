/**
 * "How much house can I afford?": the shapes of data/affordability.json. Shared by
 * scripts/data/buildAffordability.ts (writes the file) and src/lib/data/affordability.ts
 * (reads it), so the script never loads the JSON it is about to write.
 */
import type { TypeGroup } from "@/lib/data/priceChangeModel";

/** Price steps of the counts: $100,000 to $3,000,000 by $25,000. */
export const PRICE_EDGES: number[] = Array.from({ length: 117 }, (_, i) => 100_000 + i * 25_000);

export interface AffordCity {
  city: string;
  slug: string;
  sales: number;
  /** cum[i] = sales at or under PRICE_EDGES[i]. */
  cum: number[];
  /** Per home type; null when fewer than the minimum sales. */
  byType: Record<TypeGroup, { sales: number; median: number; cum: number[] } | null>;
}

export interface AffordabilityFile {
  generatedAt: string;
  from: string;
  /** Exclusive. */
  to: string;
  edges: number[];
  cities: AffordCity[];
}
