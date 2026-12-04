import { describe, it, expect } from "vitest";
import { layerSide, lensLayers, switchSide, type LayerKey } from "./layers";

const s = (...k: LayerKey[]) => new Set<LayerKey>(k);
const sorted = (x: Set<LayerKey>) => [...x].sort();

describe("layer sides (phone Buy | Rent switch)", () => {
  it("reads the side from the lit layers", () => {
    expect(layerSide(s("forSale"))).toBe("buy");
    expect(layerSide(s("forSale", "sold"))).toBe("buy");
    expect(layerSide(s("sold"))).toBe("buy");
    expect(layerSide(s("delisted"))).toBe("buy");
    expect(layerSide(s("forRent"))).toBe("rent");
    expect(layerSide(s("leased"))).toBe("rent");
    expect(layerSide(s("leased", "delisted"))).toBe("rent");
  });

  it("keeps the same statuses on the other side", () => {
    expect(sorted(switchSide(s("forSale"), "rent"))).toEqual(["forRent"]);
    expect(sorted(switchSide(s("forSale", "sold"), "rent"))).toEqual(["forRent", "leased"]);
    expect(sorted(switchSide(s("sold", "delisted"), "rent"))).toEqual(["delisted", "leased"]);
    expect(sorted(switchSide(s("forRent", "leased"), "buy"))).toEqual(["forSale", "sold"]);
  });

  it("is a no-op on the current side and never empties", () => {
    expect(sorted(switchSide(s("forSale", "sold"), "buy"))).toEqual(["forSale", "sold"]);
    expect(switchSide(s("delisted"), "rent").size).toBe(1);
  });

  it("lens shortcut lands on Buy with For Sale lit", () => {
    expect(sorted(lensLayers(s("forRent")))).toEqual(["forSale"]);
    expect(sorted(lensLayers(s("leased")))).toEqual(["forSale", "sold"]);
    expect(sorted(lensLayers(s("sold", "delisted")))).toEqual(["delisted", "forSale", "sold"]);
  });
});
