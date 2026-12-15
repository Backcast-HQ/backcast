// What a starter's metrics are for a brand (ADR 0042), from the catalog's own bindings: a bare key
// reading one source becomes that source, several become one each, and a total only a blend can
// answer is left for the brand's offer, or is the team's blend once accepted.
import { checkDefinition, dashboardDefinition } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import { sourcesNamed, starterSources } from "../lib/starter-sources.ts";

const providers = new Set(["shopify", "ga4", "google-ads", "meta-ads"]);

describe("starterSources", () => {
  it("reads each metric's sources as the bare key did", () => {
    const { keys, name } = starterSources(providers, new Set());
    expect(keys("revenue")).toEqual(["revenue@shopify"]);
    expect(keys("aov")).toEqual(["aov@shopify"]);
    expect(keys("sessions")).toEqual(["sessions@ga4"]);
    expect(keys("spend")).toEqual(["spend@google-ads", "spend@meta-ads"]);
    expect(keys("ctr")).toEqual(["ctr@google-ads", "ctr@meta-ads"]);
    // Shopify's sales over the ad platforms' spend, or spend over GA4's leads: only a blend.
    expect(keys("roas")).toEqual([]);
    expect(keys("cost_per_order")).toEqual([]);
    expect(keys("cost_per_lead")).toEqual([]);
    // A source the brand doesn't have: its tile says so, where one source alone answers it.
    expect(keys("search_clicks")).toEqual(["search_clicks@gsc"]);
    expect(name("meta-ads")).toBe("Meta Ads");
  });

  it("never reads a platform's own claims for a store-wide total the brand has no store for", () => {
    const { keys } = starterSources(new Set(["meta-ads"]), new Set());
    expect(keys("roas")).toEqual([]);
    expect(keys("revenue")).toEqual(["revenue@shopify"]);
    expect(keys("spend")).toEqual(["spend@meta-ads"]);
    // With no source at all, a total of several platforms has no tile to keep.
    expect(starterSources(new Set(), new Set()).keys("spend")).toEqual([]);
    expect(starterSources(new Set(), new Set()).keys("leads")).toEqual(["leads@ga4"]);
  });

  it("uses an accepted ready-made blend for the total it stands for", () => {
    const { keys } = starterSources(providers, new Set(["total_ad_spend", "mer"]));
    expect(keys("spend")).toEqual(["blend.total_ad_spend"]);
    expect(keys("roas")).toEqual(["blend.mer"]);
    expect(keys("cost_per_order")).toEqual([]);
  });

  it("reads back what a Dashboard was made for, so an unedited one is known", () => {
    for (const blends of [new Set<string>(), new Set(["total_ad_spend", "cost_per_order"])]) {
      const made = dashboardDefinition({
        brandType: "online_store",
        dimensions: [],
        sources: starterSources(providers, blends),
      });
      expect(checkDefinition(made).ok).toBe(true);
      const again = dashboardDefinition({
        brandType: "online_store",
        dimensions: [],
        sources: sourcesNamed(made),
      });
      expect(again).toEqual(made);
    }
  });
});
