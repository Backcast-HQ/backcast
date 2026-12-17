import { describe, expect, it } from "vitest";
import { providerSetup } from "../lib/connectors.ts";
import { googleProducts, googleScopes, GOOGLE_PRODUCTS, OAUTH_PROVIDERS } from "../lib/oauth.ts";
import { skippedProduct } from "../lib/oauth-copy.ts";

describe("Connect Google's products", () => {
  it("lists every Google connector with a sign-in, and no other", () => {
    expect([...GOOGLE_PRODUCTS].sort()).toEqual(
      Object.keys(OAUTH_PROVIDERS)
        .filter((p) => OAUTH_PROVIDERS[p]?.family === "google")
        .sort(),
    );
    for (const p of GOOGLE_PRODUCTS) expect(providerSetup(p), p).toBeDefined();
  });

  it("takes the products chosen in the chooser's order, once each, and nothing tampered", () => {
    expect(googleProducts(["sheets", "ga4", "sheets"])).toEqual(["ga4", "sheets"]);
    expect(googleProducts([])).toEqual([]);
    expect(googleProducts(["ga4", "meta-ads"])).toEqual([]);
  });

  it("asks for every chosen product's scopes in one sign-in, openid once", () => {
    expect(googleScopes(["gsc", "youtube"])).toEqual([
      "openid",
      "https://www.googleapis.com/auth/webmasters.readonly",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ]);
  });

  it("says plainly why a chosen product was skipped", () => {
    expect(skippedProduct("Search Console", "scope")).toMatch(
      /^Google didn't allow Backcast to read Search Console: its box was unticked/,
    );
    expect(skippedProduct("Google Ads", "testaccess")).toMatch(/Test access/);
    expect(skippedProduct("GA4", "noaccounts")).toBe(
      "This Google account reaches no GA4 accounts Backcast can connect.",
    );
    expect(skippedProduct("GA4", "anything else")).toMatch(/^Signing in for GA4 didn't work/);
  });
});
