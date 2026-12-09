import { describe, expect, it } from "vitest";
import { readCredentials } from "../lib/connect.ts";
import { PROVIDERS, providerSetup, shopDomain } from "../lib/connectors.ts";

describe("provider setups", () => {
  it("take a shop domain the way people copy it", () => {
    for (const pasted of [
      "example.myshopify.com",
      "Example.MyShopify.com",
      "https://example.myshopify.com/",
      "http://example.myshopify.com//",
    ]) {
      expect(shopDomain(pasted)).toBe("example.myshopify.com");
    }
    const shopify = providerSetup("shopify");
    if (!shopify) throw new Error("no shopify setup");
    expect(
      readCredentials(shopify, {
        shop: " https://Example.myshopify.com/ ",
        accessToken: "shpat_not_real",
      }),
    ).toEqual({ shop: "example.myshopify.com", accessToken: "shpat_not_real" });
  });

  it("cover each connector the worker runs, once", () => {
    const ids = PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([
      "ga4",
      "google-ads",
      "gsc",
      "klaviyo",
      "meta-ads",
      "sheets",
      "shopify",
    ]);
  });

  it("are listed alphabetically by name", () => {
    expect(PROVIDERS.map((p) => p.name)).toEqual([
      "Google Ads",
      "Google Analytics 4",
      "Google Search Console",
      "Google Sheets",
      "Klaviyo",
      "Meta Ads",
      "Shopify",
    ]);
  });
});
