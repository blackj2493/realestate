/**
 * Key facts — the plain two-column table a phone reader scans first (type, size, lot,
 * age, parking, basement, taxes, fees, MLS®). Every one of these facts is already in
 * the data sheet, but on a phone that sheet sits below the whole analysis stack, so a
 * question like "how many cars fit, and how many in the garage?" took several screens
 * and taps (owner feedback 2026-12-03, "HouseSigma is so much simpler").
 *
 * Pure and deterministic. Inputs are public IDX fields only; days on market and the
 * listed date are passed in for ACTIVE listings only (a sold listing's DOM is
 * VOW-derived). Each row renders only when the feed carries the fact — nothing guessed.
 */
import { basementLabel } from "@/lib/listings/basementLabel";

export interface KeyFact {
  label: string;
  value: string;
  /** Optional second line under the value (e.g. the garage + driveway split). */
  sub?: string;
}

export interface KeyFactsOptions {
  /** Active listings only: the public days-on-market and the listed date. */
  active?: { daysOnMarket: number; listedIso?: string | null } | null;
  /** Leases: the tenant pays neither the property tax nor the condo fee. */
  isLease?: boolean;
}

const str = (v: unknown): string | null => {
  if (Array.isArray(v)) {
    const parts = v.map((x) => String(x).trim()).filter(Boolean);
    return parts.length ? parts.join(", ") : null;
  }
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
};
const num = (v: unknown): number | null =>
  v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;
const trim2 = (n: number) => String(Math.round(n * 100) / 100);

/**
 * "4 total" + "2 garage + 2 driveway". TRREB's ParkingTotal is CoveredSpaces (garage)
 * plus ParkingSpaces (driveway) on ~92% of listings; the split is shown only when the
 * three agree, otherwise the garage count alone (never an invented driveway number).
 */
export function parkingFact(payload: Record<string, unknown>): KeyFact | null {
  const total = num(payload.ParkingTotal);
  const garage = num(payload.CoveredSpaces);
  const drive = num(payload.ParkingSpaces);
  const garageType = str(payload.GarageType);
  const gLabel = (g: number) => `${trim2(g)} garage${garageType && !/^none$/i.test(garageType) ? ` (${garageType})` : ""}`;
  if (total == null && garage == null) return null;
  if (total == null) return { label: "Parking", value: gLabel(garage!) };
  const value = `${trim2(total)} total`;
  if (garage != null && drive != null && garage + drive === total && garage > 0) {
    return { label: "Parking", value, sub: `${gLabel(garage)} + ${trim2(drive)} driveway` };
  }
  if (garage != null && garage > 0 && garage <= total) return { label: "Parking", value, sub: `${gLabel(garage)}` };
  return { label: "Parking", value };
}

/** Phone spec-strip value: "2 + 1" (garage + driveway) when the split is known. */
export function parkingSplitShort(payload: Record<string, unknown>): string | null {
  const total = num(payload.ParkingTotal);
  const garage = num(payload.CoveredSpaces);
  const drive = num(payload.ParkingSpaces);
  if (total == null || garage == null || drive == null || garage + drive !== total || garage <= 0) return null;
  return `${trim2(garage)} + ${trim2(drive)}`;
}

function lotFact(payload: Record<string, unknown>): string | null {
  const w = num(payload.LotWidth);
  const d = num(payload.LotDepth);
  if (!w || !d) return null;
  const unit = /met/i.test(str(payload.LotSizeUnits) ?? "") ? "m" : "ft";
  return `${trim2(w)} × ${trim2(d)} ${unit}`;
}

function sizeFact(payload: Record<string, unknown>): string | null {
  const area = num(payload.BuildingAreaTotal);
  const units = str(payload.BuildingAreaUnits);
  if (area && (!units || /feet|ft/i.test(units))) return `${Math.round(area).toLocaleString("en-CA")} sq ft`;
  const band = str(payload.LivingAreaRange);
  return band ? `${band.replace(/-/g, "–")} sq ft` : null;
}

function ageFact(payload: Record<string, unknown>): string | null {
  const age = str(payload.ApproximateAge);
  if (!age) return null;
  return /^\d/.test(age) ? `${age.replace(/-/g, "–")} years` : age;
}

function fmtDate(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Toronto" });
}

export function buildKeyFacts(payload: Record<string, unknown>, opts: KeyFactsOptions = {}): KeyFact[] {
  const rows: (KeyFact | null)[] = [];
  const add = (label: string, value: string | null, sub?: string) => rows.push(value ? { label, value, ...(sub ? { sub } : {}) } : null);

  add("Type", str(payload.PropertySubType));
  add("Style", str(payload.ArchitecturalStyle));
  add("Size", sizeFact(payload));
  add("Lot", lotFact(payload));
  add("Age", ageFact(payload));
  rows.push(parkingFact(payload));
  const basement = basementLabel(payload as { Basement?: string[] | string | null });
  add("Basement", basement === "None" ? null : basement);
  add("Heating", str(payload.HeatType));
  add("Cooling", str(payload.Cooling));
  add("Faces", str(payload.DirectionFaces));

  if (!opts.isLease) {
    const tax = num(payload.TaxAnnualAmount);
    const taxType = str(payload.TaxType);
    // TaxType "TMI" carries a commercial TMI figure, not a property tax.
    if (tax && tax > 0 && !/tmi/i.test(taxType ?? "")) {
      const year = num(payload.TaxYear);
      add("Taxes", `${usd(tax)} / yr${year ? ` (${year})` : ""}`);
    }
    const fee = num(payload.AssociationFee);
    if (fee && fee > 0) add("Maintenance fee", `${usd(fee)} / month`);
  }

  if (opts.active) {
    if (opts.active.listedIso) add("Listed", fmtDate(opts.active.listedIso));
    add("Days on market", String(opts.active.daysOnMarket));
  }
  add("MLS®", str(payload.ListingKey));

  return rows.filter((r): r is KeyFact => r != null);
}
