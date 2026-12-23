import { describe, expect, it } from "vitest";
import { cleanName, isInviteToken, mergePartnerHomes, nameList, type SavedRow } from "./model";

const row = (user_id: string, listing_key: string): SavedRow => ({ user_id, listing_key, address: "1 Main St", city: "Toronto", thumb: null, list_price: 900000 });
const members = [{ user_id: "me", display_name: "Kim" }, { user_id: "a", display_name: "Alex" }, { user_id: "s", display_name: "Sam" }];

describe("mergePartnerHomes", () => {
  it("lists each home once, with every other person who saved it", () => {
    const out = mergePartnerHomes([row("a", "W1234567"), row("s", "W1234567"), row("s", "C7654321")], members, "me");
    expect(out.map((h) => [h.listing_key, h.savedBy])).toEqual([["W1234567", ["Alex", "Sam"]], ["C7654321", ["Sam"]]]);
  });
  it("never returns the reader's own saves or a stranger's", () => {
    expect(mergePartnerHomes([row("me", "W1234567"), row("stranger", "C7654321")], members, "me")).toEqual([]);
  });
  it("keeps to the 100-listing display cap and leaks no user id", () => {
    const out = mergePartnerHomes(Array.from({ length: 150 }, (_, i) => row("a", `W${1000000 + i}`)), members, "me");
    expect(out).toHaveLength(100);
    expect(JSON.stringify(out)).not.toContain("user_id");
  });
});

describe("cleanName", () => {
  it("trims and folds spaces", () => expect(cleanName("  Mary   Ann ")).toBe("Mary Ann"));
  it("rejects empty, long and link names", () => {
    for (const bad of ["", "   ", "x".repeat(41), "see http://a.b", "www.evil.example", "win.com", 5, null]) expect(cleanName(bad)).toBeNull();
  });
});

it("isInviteToken accepts only our token shape", () => {
  expect(isInviteToken("abcdefghijklmnopqrstuvwx")).toBe(true);
  for (const bad of ["short", "a".repeat(65), "abcdefghijklmnopqrst/../x", null]) expect(isInviteToken(bad)).toBe(false);
});

it("nameList reads naturally", () => {
  expect([nameList([]), nameList(["Alex"]), nameList(["Alex", "Sam"]), nameList(["Alex", "Sam", "Kim"])]).toEqual(["", "Alex", "Alex and Sam", "Alex, Sam and Kim"]);
});
