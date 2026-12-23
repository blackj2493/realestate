/**
 * Saved-home push alerts, the pure half: which events are worth a push, what the notification
 * says, and which subscriptions we accept. No I/O (model.test.ts).
 *
 * Two listing rules shape the text. A sold PRICE never leaves the VOW gate, so a sale says only
 * that it happened. And a listing shown with its address must name its brokerage (TRREB §6.3(c)),
 * so when the brokerage is unknown the notification names no home.
 */
import type { DropAlert, StatusChangeAlert } from "@/lib/alerts/digest";
import type { StatusAlertKind } from "@/lib/alerts/transitions";
import { formatPrice } from "@/lib/utils";

export interface PushEvent {
  /** Same news = same key, whatever night it is found again. */
  key: string;
  listing_key: string;
  kind: "drop" | StatusAlertKind;
  address: string;
  brokerage: string | null;
  oldPrice?: number;
  newPrice?: number | null;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
}

export function pushEvents(drops: DropAlert[], changes: StatusChangeAlert[]): PushEvent[] {
  return [
    ...drops.map((d) => ({
      key: `${d.listing_key}:drop:${d.newPrice}`,
      listing_key: d.listing_key,
      kind: "drop" as const,
      address: d.address,
      brokerage: d.brokerage,
      oldPrice: d.oldPrice,
      newPrice: d.newPrice,
    })),
    ...changes.map((c) => ({
      key: `${c.listing_key}:${c.kind}`,
      listing_key: c.listing_key,
      kind: c.kind,
      address: c.address,
      brokerage: c.brokerage,
      newPrice: c.newPrice ?? null,
    })),
  ];
}

const LABEL: Record<PushEvent["kind"], { one: string; anonymous: string; many: (n: number) => string }> = {
  drop: {
    one: "Price drop",
    anonymous: "A home you saved dropped its price",
    many: (n) => `${n} price drop${n === 1 ? "" : "s"}`,
  },
  sold: { one: "Sold", anonymous: "A home you saved has sold", many: (n) => `${n} sold` },
  "sold-conditional": {
    one: "Sold conditionally",
    anonymous: "A home you saved sold conditionally",
    many: (n) => `${n} sold conditionally`,
  },
  "back-on-market": {
    one: "Back on the market",
    anonymous: "A home you saved is back on the market",
    many: (n) => `${n} back on the market`,
  },
  relisted: {
    one: "Listed again",
    anonymous: "A home you saved is listed again",
    many: (n) => `${n} listed again`,
  },
  "off-market": {
    one: "No longer for sale",
    anonymous: "A home you saved is no longer listed",
    many: (n) => `${n} no longer listed`,
  },
  gone: {
    one: "No longer listed",
    anonymous: "A home you saved is no longer listed",
    many: (n) => `${n} no longer listed`,
  },
};
const ORDER: PushEvent["kind"][] = [
  "drop", "back-on-market", "relisted", "sold-conditional", "sold", "off-market", "gone",
];
const TAGS = "utm_source=push&utm_medium=push&utm_campaign=saved_homes";

/** One notification for everything one person has waiting. */
export function pushMessage(events: PushEvent[]): PushMessage | null {
  if (events.length === 0) return null;
  if (events.length > 1) {
    // Several kinds can share a phrase ("off-market" and "gone"): count by phrase, not kind.
    const parts = ORDER.flatMap((k) => {
      if (k === "gone") return [];
      const n = events.filter((e) => e.kind === k || (k === "off-market" && e.kind === "gone")).length;
      return n ? [LABEL[k].many(n)] : [];
    });
    return {
      title: `${events.length} updates on your saved homes`,
      body: parts.join(", "),
      url: `/dashboard?${TAGS}#saved-homes`,
    };
  }
  const e = events[0];
  const url = `/properties/${encodeURIComponent(e.listing_key)}?${TAGS}`;
  if (!e.brokerage || !e.address) return { title: LABEL[e.kind].anonymous, body: "Tap to see which one.", url };
  const by = `Listed by ${e.brokerage}`;
  let body = by;
  if (e.kind === "drop" && e.newPrice && e.oldPrice) {
    body = `Now ${formatPrice(e.newPrice)}, down ${formatPrice(e.oldPrice - e.newPrice)}. ${by}`;
  } else if (e.kind === "relisted" && e.newPrice) {
    body = `Asking ${formatPrice(e.newPrice)}. ${by}`;
  }
  return { title: `${LABEL[e.kind].one}: ${e.address}`, body, url };
}

/** Phones ring only in the day. The cron can start hours late; a late run waits for tomorrow. */
export function inSendHours(now: Date): boolean {
  const h = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", hourCycle: "h23" }).format(now)
  );
  return h >= 8 && h < 21;
}

/** The push services browsers really use. The server POSTs to this URL, so nothing else is accepted. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];
const B64URL = /^[A-Za-z0-9_-]+=*$/;

export interface PushKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** A browser's PushSubscription JSON, checked. Null = refuse it. */
export function parseSubscription(raw: unknown): PushKeys | null {
  const s = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const { endpoint } = s;
  const p256dh = s.keys?.p256dh;
  const auth = s.keys?.auth;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (endpoint.length > 2048 || p256dh.length > 200 || auth.length > 100) return null;
  if (!B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.port || u.username || !PUSH_HOSTS.some((h) => h.test(u.hostname))) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}
