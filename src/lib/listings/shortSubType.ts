/**
 * Short display names for TRREB PropertySubType values, for narrow rows on a phone
 * ("Att/Row/Townhouse" cut to "Att/Row/…" told the reader nothing). Unknown values pass through.
 */
const SHORT: Record<string, string> = {
  "Att/Row/Townhouse": "Townhouse",
  "Attached/Row/Street Townhouse": "Townhouse",
  "Semi-Detached": "Semi",
  "Condo Apartment": "Condo",
  "Condo Townhouse": "Condo town",
  "Co-op Apartment": "Co-op",
  "Detached Condo": "Detached condo",
  "Common Element Condo": "Condo",
};

export function shortSubType(subType: string | null | undefined): string | null {
  const t = (subType ?? "").trim();
  if (!t) return null;
  return SHORT[t] ?? t;
}
