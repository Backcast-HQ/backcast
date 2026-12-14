// Sourced metric keys (ADR 0042): parsing, which sources each metric has, and that every binding
// says which providers it reads.
import { describe, expect, it } from "vitest";
import {
  bindingSources,
  catalogInputs,
  genericProviders,
  getMetric,
  METRICS,
  metricSources,
  parseSourcedKey,
  resolveInput,
  sourcedKeyProblem,
  type Binding,
} from "../src/index.ts";

const AD = ["choozle", "google-ads", "linkedin-ads", "meta-ads", "tiktok-ads"];
const CONNECTION = "00000000-0000-4000-8000-0000000000aa";

describe("sourced metric keys", () => {
  it("parses a metric and its one source", () => {
    expect(parseSourcedKey("spend@meta-ads")).toEqual({ metric: "spend", source: "meta-ads" });
    expect(parseSourcedKey(`custom.calls@${CONNECTION}`)).toEqual({
      metric: "custom.calls",
      source: CONNECTION,
    });
    for (const key of ["spend", "spend@", "@meta-ads", "spend@meta-ads@google-ads"]) {
      expect(parseSourcedKey(key), key).toBeNull();
    }
  });

  it("lists an input's sources from the providers it's bound on", () => {
    expect(metricSources("spend")).toEqual(AD);
    expect(metricSources("sessions")).toEqual(["ga4"]);
    expect(metricSources("leads")).toEqual(["ga4"]);
    expect(metricSources("delivered")).toEqual(["klaviyo"]);
    expect(metricSources("ad_leads")).toEqual(["google-ads", "linkedin-ads", "meta-ads"]);
    // The store's revenue, and each ad platform's claim: the source replaces the scope.
    expect(metricSources("revenue")).toEqual([...AD, "shopify"].sort());
    expect(metricSources("organic_conversions")).toEqual([]);
    expect(metricSources("custom.calls")).toBeUndefined();
    expect(metricSources("nothing")).toBeUndefined();
  });

  it("gives a rate only the sources both its parts share", () => {
    expect(metricSources("roas")).toEqual(AD);
    expect(metricSources("cost_per_order")).toEqual(AD);
    expect(metricSources("units_per_order")).toEqual(["shopify"]);
    expect(metricSources("open_rate")).toEqual(["klaviyo"]);
    // Ad spend over GA4's leads or Shopify's new customers: only a team's blend.
    expect(metricSources("cost_per_lead")).toEqual([]);
    expect(metricSources("cost_per_new_customer")).toEqual([]);
  });

  it("lists only the platforms that fill a column some platforms leave null", () => {
    expect(metricSources("thruplays")).toEqual(["meta-ads"]);
    expect(metricSources("cost_per_thruplay")).toEqual(["meta-ads"]);
    expect(metricSources("video_views_6s")).toEqual(["tiktok-ads"]);
    expect(metricSources("video_views_2s")).toEqual(["meta-ads", "tiktok-ads"]);
    expect(metricSources("all_conversions")).toEqual(["google-ads"]);
    expect(metricSources("cart_revenue")).toEqual(["google-ads"]);
    expect(metricSources("view_through_conversions")).toEqual(["google-ads"]);
    expect(metricSources("paid_engagements")).toEqual(["google-ads", "linkedin-ads"]);
    expect(metricSources("likes")).toEqual(["linkedin-ads", "tiktok-ads"]);
    expect(metricSources("video_views")).toEqual(AD.filter((p) => p !== "choozle"));
    expect(metricSources("video_completions")).toEqual(AD.filter((p) => p !== "choozle"));
    // ThruPlays are Meta's alone: Google's would always be no data, so it's refused.
    expect(sourcedKeyProblem("thruplays@google-ads")).toMatch(
      /has no source google-ads: it has meta-ads/,
    );
    expect(sourcedKeyProblem("thruplays@meta-ads")).toBeNull();
    // Every platform's spend, still.
    expect(metricSources("spend")).toEqual(AD);
  });

  it("says why a sourced key can't be asked for", () => {
    expect(sourcedKeyProblem("spend@meta-ads")).toBeNull();
    expect(sourcedKeyProblem("revenue@shopify")).toBeNull();
    expect(sourcedKeyProblem(`custom.calls@${CONNECTION}`)).toBeNull();
    expect(sourcedKeyProblem("spend")).toMatch(/names no source/);
    expect(sourcedKeyProblem("spend@shopify")).toMatch(/has no source shopify: it has choozle/);
    expect(sourcedKeyProblem("cost_per_lead@ga4")).toMatch(/only a blend/);
    expect(sourcedKeyProblem("organic_conversions@ga4")).toMatch(/no source yet/);
    expect(sourcedKeyProblem("custom.calls@sheets")).toMatch(/connection's id/);
    expect(sourcedKeyProblem("nothing@meta-ads")).toMatch(/unknown metric/);
  });

  it("never lists a generic connector as a catalog metric's source", () => {
    expect(genericProviders().sort()).toEqual(["csv", "sheets"]);
    for (const metric of METRICS) {
      for (const source of metricSources(metric.key) ?? []) {
        expect(genericProviders(), `${metric.key}@${source}`).not.toContain(source);
      }
    }
  });
});

describe("binding sources", () => {
  const every = {
    leadEvents: ["lead"],
    purchaseActions: [{ connectionId: CONNECTION, actionId: "purchase" }],
    leadActions: [{ connectionId: CONNECTION, actionId: "lead" }],
  };
  const all = (b: Binding): Binding[] => [b, ...(b.recuts ?? []).flatMap(all)];

  it("names the providers every binding reads, under both revenue scopes", () => {
    for (const input of catalogInputs()) {
      for (const scope of ["whole_store", "attributed"] as const) {
        const resolved = resolveInput(input, scope, "net", every);
        if (!("bindings" in resolved)) continue;
        // A part paired by platform (ADR 0032) may name none of a re-cut's: that one reads nothing.
        for (const b of resolved.bindings.flatMap(all)) {
          const named = b.providers !== undefined || bindingSources(b).length > 0;
          expect(named, `${input} (${scope})`).toBe(true);
        }
      }
    }
  });

  it("gives every bound catalog input at least one source", () => {
    for (const input of catalogInputs().filter((i) => getMetric(i) !== undefined)) {
      const bound = (["whole_store", "attributed"] as const).some(
        (scope) => "bindings" in resolveInput(input, scope, "net", every),
      );
      if (bound) expect(metricSources(input)?.length, input).toBeGreaterThan(0);
    }
  });
});
