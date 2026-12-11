import { describe, expect, it } from "vitest";
import { MAX_SEEN_EVENTS, freshEvents, normalizeSeenEvents } from "./feedEvents";

const V1 = 1_000;
const V2 = 2_000;

describe("freshEvents", () => {
  it("records every current event as old the first time, so nothing replays as news", () => {
    const r = freshEvents(["a|sold", "b|stale"], undefined, V1);
    expect(r.fresh.size).toBe(0);
    expect(r.next).toEqual({ "a|sold": 0, "b|stale": 0 });
    expect(r.changed).toBe(true);
  });

  it("shows a new event on the visit that first sees it, and not on the next visit", () => {
    const first = freshEvents(["a|sold"], {}, V1);
    expect([...first.fresh]).toEqual(["a|sold"]);
    expect(first.next).toEqual({ "a|sold": V1 });
    // Same visit, after the write: still shown, nothing more to store.
    const again = freshEvents(["a|sold"], first.next, V1);
    expect([...again.fresh]).toEqual(["a|sold"]);
    expect(again.changed).toBe(false);
    // Next visit: gone from the brief.
    const later = freshEvents(["a|sold"], first.next, V2);
    expect(later.fresh.size).toBe(0);
    expect(later.changed).toBe(false);
  });

  it("treats a second price cut as a new event", () => {
    const seen = { "a|drop|900000": V1 };
    const r = freshEvents(["a|drop|850000"], seen, V2);
    expect([...r.fresh]).toEqual(["a|drop|850000"]);
    expect(r.next).toEqual({ "a|drop|850000": V2 });
  });

  it("drops keys for homes no longer saved", () => {
    const r = freshEvents([], { "a|sold": V1 }, V2);
    expect(r.next).toEqual({});
    expect(r.changed).toBe(true);
  });
});

describe("normalizeSeenEvents", () => {
  it("keeps numbers only and rejects non-objects", () => {
    expect(normalizeSeenEvents(undefined)).toBeUndefined();
    expect(normalizeSeenEvents([1])).toBeUndefined();
    expect(normalizeSeenEvents({ a: 1, b: "x", c: -1, d: Number.NaN })).toEqual({ a: 1 });
  });

  it("caps the record, keeping the newest", () => {
    const raw = Object.fromEntries(Array.from({ length: MAX_SEEN_EVENTS + 5 }, (_, i) => [`k${i}`, i]));
    const out = normalizeSeenEvents(raw)!;
    expect(Object.keys(out)).toHaveLength(MAX_SEEN_EVENTS);
    expect(out.k0).toBeUndefined();
    expect(out[`k${MAX_SEEN_EVENTS + 4}`]).toBe(MAX_SEEN_EVENTS + 4);
  });
});
