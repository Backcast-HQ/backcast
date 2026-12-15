// The move to sources for saved reports (ADR 0042, Migration): bare keys become their one source,
// or their parts side by side with the blend offered in their place, until the team decides.
import { describe, expect, it } from "vitest";
import {
  acceptOfferedBlend,
  bareMetricsOf,
  checkDefinition,
  declineOfferedBlend,
  migrateDefinition,
  type MetricResolver,
} from "../src/index.ts";

/** A brand with Shopify, GA4, Google Ads and Meta Ads. */
const resolve: MetricResolver = (metric, scope) => {
  const ads = ["google-ads", "meta-ads"];
  if (["revenue", "orders"].includes(metric)) {
    return scope === "attributed"
      ? { keys: ads.map((p) => `${metric}@${p}`), offer: { blend: `${metric}_attributed` } }
      : { keys: [`${metric}@shopify`] };
  }
  if (metric === "sessions") return { keys: ["sessions@ga4"] };
  if (["spend", "clicks"].includes(metric)) {
    return {
      keys: ads.map((p) => `${metric}@${p}`),
      offer: { blend: metric === "spend" ? "total_ad_spend" : "clicks" },
    };
  }
  if (metric === "roas") {
    return {
      keys: ["revenue@shopify", "spend@google-ads", "spend@meta-ads"],
      offer: { blend: "mer" },
    };
  }
  return { keys: [] };
};

const report = (modules: unknown[]) => ({
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [{ id: "t", name: "T", modules }],
});
const modulesOf = (definition: unknown) =>
  (definition as { tabs: { modules: Record<string, unknown>[] }[] }).tabs[0]?.modules ?? [];
const valid = (definition: unknown) => {
  const checked = checkDefinition(definition);
  if (!checked.ok) throw new Error(checked.problems.join("; "));
  return definition;
};

describe("the move to sources for a saved report", () => {
  it("rewrites one source in place and shows several side by side, with the blend offered", () => {
    const before = report([
      {
        id: "k",
        type: "kpis",
        metrics: ["revenue", "spend", "roas"],
        directions: { spend: "down" },
      },
    ]);
    expect(bareMetricsOf(before)).toEqual([
      { metric: "revenue", scope: "whole_store" },
      { metric: "spend", scope: "whole_store" },
      { metric: "roas", scope: "whole_store" },
    ]);
    const after = valid(migrateDefinition(before, resolve));
    expect(modulesOf(after)).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["revenue@shopify", "spend@google-ads", "spend@meta-ads"],
        directions: { "spend@google-ads": "down", "spend@meta-ads": "down" },
        offered_blends: [
          {
            blend: "total_ad_spend",
            metric: "spend",
            parts: ["spend@google-ads", "spend@meta-ads"],
            module: "k",
          },
          // Revenue from Shopify is the module's own: accepting MER never takes it away.
          {
            blend: "mer",
            metric: "roas",
            parts: ["spend@google-ads", "spend@meta-ads"],
            module: "k",
          },
        ],
      },
    ]);
    // Run again, nothing is bare, so nothing changes.
    expect(migrateDefinition(after, resolve)).toBeNull();
  });

  it("reads under the module's revenue scope and drops it, and drops what has no source", () => {
    const after = valid(
      migrateDefinition(
        report([
          { id: "a", type: "kpis", metrics: ["revenue", "sessions"], revenue_scope: "attributed" },
          { id: "n", type: "kpis", metrics: ["video_views"] },
          { id: "x", type: "text", body: "Kept" },
        ]),
        resolve,
      ),
    );
    expect(modulesOf(after)).toEqual([
      {
        id: "a",
        type: "kpis",
        metrics: ["revenue@google-ads", "revenue@meta-ads", "sessions@ga4"],
        offered_blends: [
          {
            blend: "revenue_attributed",
            metric: "revenue",
            parts: ["revenue@google-ads", "revenue@meta-ads"],
            module: "a",
          },
        ],
      },
      { id: "x", type: "text", body: "Kept" },
    ]);
  });

  it("splits a one-metric module into one per source, and puts an accepted blend in once", () => {
    const after = valid(
      migrateDefinition(report([{ id: "s", type: "scorecard", metrics: ["spend"] }]), resolve),
    );
    expect(modulesOf(after).map((m) => [m.id, m.metrics])).toEqual([
      ["s", ["spend@google-ads"]],
      ["s-2", ["spend@meta-ads"]],
    ]);
    const accepted = valid(acceptOfferedBlend(after, "total_ad_spend"));
    expect(modulesOf(accepted)).toEqual([
      { id: "s", type: "scorecard", metrics: ["blend.total_ad_spend"] },
    ]);
  });

  it("accepting one blend keeps parts another still offers; declining keeps the parts", () => {
    const after = migrateDefinition(
      report([{ id: "k", type: "kpis", metrics: ["spend", "roas", "clicks"] }]),
      resolve,
    );
    const mer = valid(acceptOfferedBlend(after, "mer"));
    expect(modulesOf(mer)[0]?.metrics).toEqual([
      "blend.mer",
      "spend@google-ads",
      "spend@meta-ads",
      "clicks@google-ads",
      "clicks@meta-ads",
    ]);
    const spend = valid(acceptOfferedBlend(mer, "total_ad_spend"));
    expect(modulesOf(spend)[0]?.metrics).toEqual([
      "blend.mer",
      "blend.total_ad_spend",
      "clicks@google-ads",
      "clicks@meta-ads",
    ]);
    const declined = valid(declineOfferedBlend(spend, "clicks"));
    expect(modulesOf(declined)).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["blend.mer", "blend.total_ad_spend", "clicks@google-ads", "clicks@meta-ads"],
      },
    ]);
    // Neither applies twice, nor where it was never offered.
    expect(acceptOfferedBlend(declined, "clicks")).toBeNull();
    expect(declineOfferedBlend(declined, "mer")).toBeNull();
  });

  it("leaves modules that already name their sources, and ones it can't read, as stored", () => {
    const odd = { id: "o", type: "kpis", metrics: "spend" };
    const sourced = { id: "s", type: "kpis", metrics: ["spend@meta-ads"] };
    expect(migrateDefinition(report([odd, sourced]), resolve)).toBeNull();
  });
});
