/**
 * Search together: up to 4 accounts see the homes each other saved (migration 187).
 * Pure helpers + the API shapes, shared by the routes, the invite page and the dashboard.
 */
import type { WatchItem } from "@/lib/watchlist/useWatchlist";

export const MAX_PEOPLE = 4;
export const NAME_MAX = 40;
/** TRREB display cap (CLAUDE.md §4). */
export const MAX_PARTNER_HOMES = 100;

export interface PartnerHome extends WatchItem {
  /** Names of the other people who saved it, never the reader. */
  savedBy: string[];
}

export interface SearchGroup {
  /** The other people, by first name. Empty while an invite is still open. */
  others: string[];
  myName: string;
  /** The open invite link's path, when there is one. */
  invitePath: string | null;
}

export interface SearchGroupResponse {
  group: SearchGroup | null;
  homes: PartnerHome[];
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
export const isInviteToken = (t: unknown): t is string => typeof t === "string" && TOKEN_RE.test(t);
export const invitePath = (token: string) => `/join/${token}`;

/** One line, no control characters, no links: the name is shown to another person. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!name || name.length > NAME_MAX || /https?:|www\.|\.(com|ca|net|org)\b/i.test(name)) return null;
  return name;
}

export interface MemberRow { user_id: string; display_name: string }
export interface SavedRow {
  user_id: string;
  listing_key: string;
  address: string | null;
  city: string | null;
  thumb: string | null;
  list_price: number | null;
}

/** One entry per home, newest save first (the rows come in that order), with who saved it. */
export function mergePartnerHomes(rows: SavedRow[], members: MemberRow[], me: string): PartnerHome[] {
  const names = new Map(members.filter((m) => m.user_id !== me).map((m) => [m.user_id, m.display_name]));
  const byKey = new Map<string, PartnerHome>();
  for (const r of rows) {
    const name = names.get(r.user_id);
    if (!name) continue;
    const seen = byKey.get(r.listing_key);
    if (seen) {
      seen.savedBy.push(name);
      continue;
    }
    byKey.set(r.listing_key, {
      listing_key: r.listing_key,
      address: r.address ?? undefined,
      city: r.city ?? undefined,
      thumb: r.thumb ?? undefined,
      list_price: r.list_price == null ? undefined : Number(r.list_price),
      savedBy: [name],
    });
  }
  return [...byKey.values()].slice(0, MAX_PARTNER_HOMES);
}

/** "Alex", "Alex and Sam", "Alex, Sam and Kim". */
export function nameList(names: string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const JOIN_ERRORS: Record<string, string> = {
  invalid: "This invite was already used or has expired. Ask for a new link.",
  in_other_group: "You already search with someone. Leave that search on your dashboard first, then open this link again.",
  full: `This search already has ${MAX_PEOPLE} people.`,
};
