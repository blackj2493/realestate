import type { TransactionMode } from "@/lib/filters/fundamentals";

export type LayerKey = "forSale" | "sold" | "leased" | "delisted" | "forRent";
export const LAYER_KEYS: LayerKey[] = ["forSale", "sold", "forRent", "leased", "delisted"];

/** Toggle a layer; never returns an empty set (the last lit layer stays on).
 *  forSale/forRent are mutually exclusive (different price contexts); lighting one
 *  clears the other. Sold/Leased comp overlays are independent. */
export function toggleLayer(layers: Set<LayerKey>, key: LayerKey): Set<LayerKey> {
  const next = new Set(layers);
  if (next.has(key)) {
    if (next.size === 1) return next; // refuse to empty
    next.delete(key);
  } else {
    next.add(key);
    if (key === "forSale") next.delete("forRent");
    if (key === "forRent") next.delete("forSale");
  }
  return next;
}

/** The phone bar's two sides (2026-12-04): a Buy | Rent switch plus a status menu
 *  replace the five-chip row, which ran off a phone's edge ("DE-" cut off). Each side
 *  lists its own layers; De-listed belongs to both. */
export type LayerSide = "buy" | "rent";
export const SIDE_LAYERS: Record<LayerSide, LayerKey[]> = {
  buy: ["forSale", "sold", "delisted"],
  rent: ["forRent", "leased", "delisted"],
};
const OTHER_SIDE: Record<LayerKey, LayerKey> = {
  forSale: "forRent",
  forRent: "forSale",
  sold: "leased",
  leased: "sold",
  delisted: "delisted",
};

/** Which side the lit layers belong to: an active rent layer, else a lone Leased, means Rent. */
export function layerSide(layers: Set<LayerKey>): LayerSide {
  if (layers.has("forRent")) return "rent";
  if (layers.has("forSale")) return "buy";
  if (layers.has("leased") && !layers.has("sold")) return "rent";
  return "buy";
}

/** Flip to the other side, keeping the same statuses: For Sale ↔ For Rent, Sold ↔ Leased. */
export function switchSide(layers: Set<LayerKey>, side: LayerSide): Set<LayerKey> {
  if (layerSide(layers) === side) return new Set(layers);
  const keep = SIDE_LAYERS[side];
  const next = new Set<LayerKey>();
  for (const k of layers) next.add(keep.includes(k) ? k : OTHER_SIDE[k]);
  return next;
}

/** The phone lens's "Show homes for sale": the Buy side with For Sale lit (keeps any
 *  Sold / De-listed comps already on the map). */
export function lensLayers(layers: Set<LayerKey>): Set<LayerKey> {
  return switchSide(layers, "buy").add("forSale");
}

/** Price-slider / class axis follow the active transaction: sale wins, else rent. */
export function transactionModeForLayers(layers: Set<LayerKey>): TransactionMode {
  if (layers.has("forSale")) return "sale";
  if (layers.has("forRent")) return "rent";
  return "sale";
}

export type CompKind = "sold" | "leased" | "delisted";

export interface LayerQueryPlan {
  active: { enabled: true; sale: boolean; rent: boolean } | null;
  comps: CompKind[];
}

/** Which sources to fetch: one active Typesense query (sale/rent) + comp routes. */
export function queryPlan(layers: Set<LayerKey>): LayerQueryPlan {
  const sale = layers.has("forSale");
  const rent = layers.has("forRent");
  const comps: CompKind[] = [];
  if (layers.has("sold")) comps.push("sold");
  if (layers.has("leased")) comps.push("leased");
  if (layers.has("delisted")) comps.push("delisted");
  return { active: sale || rent ? { enabled: true, sale, rent } : null, comps };
}
