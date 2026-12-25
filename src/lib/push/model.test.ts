import { describe, expect, it } from "vitest";
import type { DropAlert, StatusChangeAlert } from "@/lib/alerts/digest";
import { inSendHours, parseSubscription, pushEvents, pushMessage } from "./model";

const drop = (o: Partial<DropAlert> = {}): DropAlert => ({
  listing_key: "W1234567", address: "14 Gaddi Way", city: "Vaughan", oldPrice: 1_250_000, newPrice: 1_199_000,
  thumb: null, brokerage: "ACME REALTY", ...o,
});
const change = (o: Partial<StatusChangeAlert> = {}): StatusChangeAlert => ({
  listing_key: "C7654321", address: "78 Fairfield Ave", city: "Toronto", kind: "sold", brokerage: "ACME REALTY", ...o,
});

describe("pushMessage", () => {
  it("is null with nothing to say", () => expect(pushMessage([])).toBeNull());

  it("names one price drop, the brokerage, and links to the home", () => {
    const m = pushMessage(pushEvents([drop()], []))!;
    expect(m.title).toBe("Price drop: 14 Gaddi Way");
    expect(m.body).toBe("Now $1,199,000, down $51,000. Listed by ACME REALTY");
    expect(m.url).toMatch(/^\/properties\/W1234567\?utm_source=push&/);
  });

  it("names no home when the brokerage is unknown (TRREB 6.3(c))", () => {
    const kinds = ["sold", "sold-conditional", "off-market", "back-on-market", "gone", "relisted"] as const;
    for (const e of [...pushEvents([drop({ brokerage: null })], []), ...kinds.flatMap((kind) => pushEvents([], [change({ kind, brokerage: null })]))]) {
      const m = pushMessage([e])!;
      expect(`${m.title} ${m.body}`).not.toMatch(/Gaddi|Fairfield|\$/);
    }
  });

  it("never carries a price on a sale", () => {
    const m = pushMessage(pushEvents([], [change({ newPrice: 900_000 })]))!;
    expect(`${m.title} ${m.body}`).not.toContain("$");
  });

  it("sums several events into one message without addresses", () => {
    const m = pushMessage(pushEvents([drop(), drop({ listing_key: "W2" })], [change(), change({ listing_key: "a", kind: "off-market" }), change({ listing_key: "b", kind: "gone" })]))!;
    expect(m.title).toBe("5 updates on your saved homes");
    expect(m.body).toBe("2 price drops, 1 sold, 2 no longer listed");
    expect(m.url).toMatch(/^\/dashboard\?.*#saved-homes$/);
  });
});

describe("pushEvents keys", () => {
  const key = (d: DropAlert) => pushEvents([d], [])[0].key;
  it("repeats for the same news and changes for a further cut", () => {
    expect(key(drop())).toBe(key(drop({ oldPrice: 1_300_000 })));
    expect(key(drop())).not.toBe(key(drop({ newPrice: 1_100_000 })));
  });
});

describe("inSendHours", () => {
  it("is 08:00 to 21:00 in Toronto, winter and summer", () => {
    expect(inSendHours(new Date("2027-01-05T12:59:00Z"))).toBe(false);
    expect(inSendHours(new Date("2027-01-05T13:30:00Z"))).toBe(true);
    expect(inSendHours(new Date("2027-07-05T13:30:00Z"))).toBe(true);
    expect(inSendHours(new Date("2027-01-06T02:00:00Z"))).toBe(false);
    expect(inSendHours(new Date("2027-01-06T05:00:00Z"))).toBe(false);
  });
});

describe("parseSubscription", () => {
  const keys = { p256dh: "BAbc_-1", auth: "x_y-1" };
  it("accepts the four real push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://web.push.apple.com/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-by3p.notify.windows.com/w/?token=abc",
    ]) expect(parseSubscription({ endpoint, keys })).toEqual({ endpoint, ...keys });
  });
  it("refuses any other address, so the sender cannot be pointed elsewhere", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/", "https://evilpush.apple.com.example/x",
      "https://notpush.apple.com.evil.test/", "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com@evil.test/", "nope", 5,
    ]) expect(parseSubscription({ endpoint, keys })).toBeNull();
    expect(parseSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a b", auth: "c" } })).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});
