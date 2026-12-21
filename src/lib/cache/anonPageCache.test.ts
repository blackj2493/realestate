import { describe, expect, it } from "vitest";
import { anonCacheRewrite, hasAuthCookie, isAnonCachePath, type AnonCacheRequest } from "./anonPageCache";

const req = (over: Partial<AnonCacheRequest>): AnonCacheRequest => ({
  method: "GET",
  pathname: "/",
  paramNames: [],
  cookieNames: [],
  ...over,
});

const AUTH = "sb-pyzgnivilxhnwzfrdkiq-auth-token";

describe("anonCacheRewrite", () => {
  it("rewrites an anonymous listing page to the cached copy", () => {
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058" }))).toBe("/anon/properties/E13756058");
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058/" }))).toBe("/anon/properties/E13756058");
  });

  it("rewrites the descriptive listing URL to the cached copy of its key", () => {
    expect(anonCacheRewrite(req({ pathname: "/property/on/toronto/9-fenwood-heights-E13756058" }))).toBe(
      "/anon/properties/E13756058",
    );
  });

  it("rewrites a keyed address page and keeps its params", () => {
    expect(anonCacheRewrite(req({ pathname: "/address/on/toronto/21-fenwood-heights-E12160951" }))).toBe(
      "/anon/address/on/toronto/21-fenwood-heights-E12160951",
    );
  });

  it("keeps a signed-in visitor on the dynamic render (VOW gating needs the session)", () => {
    for (const name of [AUTH, `${AUTH}.0`, `${AUTH}.1`]) {
      expect(anonCacheRewrite(req({ pathname: "/properties/E13756058", cookieNames: ["ph_x", name] }))).toBeNull();
      expect(anonCacheRewrite(req({ pathname: "/address/on/toronto/21-fenwood-heights-E12160951", cookieNames: [name] }))).toBeNull();
    }
  });

  it("keeps any query string on the dynamic render, except Next's _rsc", () => {
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058", paramNames: ["lens"] }))).toBeNull();
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058", paramNames: ["utm_source"] }))).toBeNull();
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058", paramNames: ["_rsc"] }))).toBe("/anon/properties/E13756058");
  });

  it("keeps a persisted lens on the dynamic render for listing pages only", () => {
    expect(anonCacheRewrite(req({ pathname: "/properties/E13756058", cookieNames: ["pp_lens"] }))).toBeNull();
    expect(anonCacheRewrite(req({ pathname: "/property/on/toronto/9-fenwood-heights-E13756058", cookieNames: ["pp_lens"] }))).toBeNull();
    expect(anonCacheRewrite(req({ pathname: "/address/on/toronto/21-fenwood-heights-E12160951", cookieNames: ["pp_lens"] }))).toBe(
      "/anon/address/on/toronto/21-fenwood-heights-E12160951",
    );
  });

  it("keeps a key-less address slug dynamic (the profile ladder can redirect)", () => {
    expect(anonCacheRewrite(req({ pathname: "/address/on/toronto/14-fenwood-heights" }))).toBeNull();
  });

  it("leaves every other page alone", () => {
    for (const pathname of ["/", "/properties", "/properties/compare", "/properties/on/toronto", "/data/housing-market/toronto", "/dashboard", "/property/on/toronto"]) {
      expect(anonCacheRewrite(req({ pathname }))).toBeNull();
    }
  });

  it("only rewrites GET and HEAD", () => {
    expect(anonCacheRewrite(req({ method: "HEAD", pathname: "/properties/E13756058" }))).toBe("/anon/properties/E13756058");
    expect(anonCacheRewrite(req({ method: "POST", pathname: "/properties/E13756058" }))).toBeNull();
  });
});

describe("hasAuthCookie", () => {
  it("matches the Supabase session cookie and its chunks only", () => {
    expect(hasAuthCookie([AUTH])).toBe(true);
    expect(hasAuthCookie([`${AUTH}.3`])).toBe(true);
    expect(hasAuthCookie(["pp_lens", "ph_phc_x_posthog", "sb-x-auth-token-code-verifier"])).toBe(false);
  });
});

describe("isAnonCachePath", () => {
  it("flags direct requests to the cached copies", () => {
    expect(isAnonCachePath("/anon")).toBe(true);
    expect(isAnonCachePath("/anon/properties/E13756058")).toBe(true);
    expect(isAnonCachePath("/anonymous-page")).toBe(false);
    expect(isAnonCachePath("/properties/E13756058")).toBe(false);
  });
});
