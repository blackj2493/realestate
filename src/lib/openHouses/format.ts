/** Open house slot and its labels. Kept apart from openHouses.ts so the alerts worker and the
 *  emails do not load the database and search clients. */
export interface OpenHouseSlot {
  date: string;
  startAt: string | null;
  endAt: string | null;
  virtual: boolean;
  url: string | null;
}

const DAY = new Intl.DateTimeFormat("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });

/** "Saturday, November 29". `date` is a local YYYY-MM-DD. */
export const dayLabel = (date: string) => DAY.format(new Date(`${date}T12:00:00Z`));

/** "2:30 p.m. to 4:00 p.m.", or "" without times. */
export function timeLabel(s: OpenHouseSlot): string {
  if (!s.startAt) return "";
  const a = TIME.format(new Date(s.startAt));
  return s.endAt ? `${a} to ${TIME.format(new Date(s.endAt))}` : a;
}
