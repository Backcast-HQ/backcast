// What a starter's metrics are for a brand (ADR 0042), from the catalog's own bindings: a bare key
// reading one source becomes that source, several become one each, and a total no one source
// answers is left out: only a team's custom metric can make one (ADR 0045).
import { checkDefinition, dashboardDefinition } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import { sourcesNamed, starterSources } from "../lib/starter-sources.ts";

const providers = new Set(["shopify", "ga4", "google-ads", "meta-ads"]);

describe("starterSources", () => {
  it("reads each metric's sources as the bare key did", () => {
    const { keys, name } = starterSources(providers);
    expect(keys("revenue")).toEqual(["revenue@shopify"]);
    expect(keys("aov")).toEqual(["aov@shopify"]);
    expect(keys("sessions")).toEqual(["sessions@ga4"]);
    expect(keys("spend")).toEqual(["spend@google-ads", "spend@meta-ads"]);
    expect(keys("ctr")).toEqual(["ctr@google-ads", "ctr@meta-ads"]);
    // Shopify's sales over the ad platforms' spend, or spend over GA4's leads: a custom metric.
    expect(keys("roas")).toEqual([]);
    expect(keys("cost_per_order")).toEqual([]);
    expect(keys("cost_per_lead")).toEqual([]);
    // A source the brand doesn't have: its tile says so, where one source alone answers it.
    expect(keys("search_clicks")).toEqual(["search_clicks@gsc"]);
    expect(name("meta-ads")).toBe("Meta Ads");
  });

  it("never reads a platform's own claims for a store-wide total the brand has no store for", () => {
    const { keys } = starterSources(new Set(["meta-ads"]));
    expect(keys("roas")).toEqual([]);
    expect(keys("revenue")).toEqual(["revenue@shopify"]);
    expect(keys("spend")).toEqual(["spend@meta-ads"]);
    // With no source at all, a total of several platforms has no tile to keep.
    expect(starterSources(new Set()).keys("spend")).toEqual([]);
    expect(starterSources(new Set()).keys("leads")).toEqual(["leads@ga4"]);
    // Leads come from GA4 or CallRail (ADR 0049): a brand with CallRail alone reads its own.
    expect(starterSources(new Set(["callrail"])).keys("leads")).toEqual(["leads@callrail"]);
    expect(starterSources(new Set(["callrail", "ga4"])).keys("leads")).toEqual([
      "leads@callrail",
      "leads@ga4",
    ]);
  });

  it("reads back what a Dashboard was made for, so an unedited one is known", () => {
    const made = dashboardDefinition({
      brandType: "online_store",
      dimensions: [],
      sources: starterSources(providers),
    });
    expect(checkDefinition(made).ok).toBe(true);
    const again = dashboardDefinition({
      brandType: "online_store",
      dimensions: [],
      sources: sourcesNamed(made),
    });
    expect(again).toEqual(made);
  });
});
