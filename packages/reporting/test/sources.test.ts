// Starters from a brand's sources (ADR 0042): every metric becomes its one source, a key per
// source, or the team's blend; never a total of sources Backcast made on its own.
import { describe, expect, it } from "vitest";
import {
  checkDefinition,
  dashboardDefinition,
  starterDefinition,
  STARTERS,
  type Module,
  type StarterSources,
} from "../src/index.ts";

const NAMES: Record<string, string> = {
  "google-ads": "Google Ads",
  "meta-ads": "Meta Ads",
  shopify: "Shopify",
  ga4: "GA4",
};
/** A brand with Shopify, GA4, Google Ads and Meta Ads, and maybe some accepted blends. */
const brand = (blends: string[] = []): StarterSources => ({
  keys: (metric) => {
    if (metric === "spend" && blends.includes("total_ad_spend")) return ["blend.total_ad_spend"];
    if (metric === "roas") return blends.includes("mer") ? ["blend.mer"] : [];
    if (metric === "cost_per_order") {
      return blends.includes("cost_per_order") ? ["blend.cost_per_order"] : [];
    }
    if (["revenue", "orders", "aov"].includes(metric)) return [`${metric}@shopify`];
    if (["sessions", "leads", "organic_sessions", "page_views"].includes(metric)) {
      return [`${metric}@ga4`];
    }
    if (["spend", "clicks", "ctr", "cost_per_click", "impressions"].includes(metric)) {
      return [`${metric}@google-ads`, `${metric}@meta-ads`];
    }
    return [];
  },
  name: (source) => NAMES[source] ?? source,
});

const metricsOf = (modules: readonly Module[]) =>
  modules.map((m) => [m.id, "metrics" in m ? m.metrics : m.type]);

describe("sourceTab", () => {
  it("leaves the starters as written without sources", () => {
    const plain = dashboardDefinition({ brandType: "online_store", dimensions: [] });
    const none = dashboardDefinition({
      brandType: "online_store",
      dimensions: [],
      sources: undefined,
    });
    expect(none).toEqual(plain);
    expect(plain.tabs[0]?.modules[0]).toMatchObject({ metrics: expect.arrayContaining(["spend"]) });
  });

  it("builds the Dashboard from the brand's sources: one-source tiles, then tiles per platform", () => {
    const def = dashboardDefinition({
      brandType: "online_store",
      dimensions: [],
      sources: brand(),
    });
    expect(checkDefinition(def).ok).toBe(true);
    const [tab] = def.tabs;
    expect(metricsOf(tab?.modules ?? [])).toEqual([
      ["dashboard-numbers", ["revenue@shopify", "orders@shopify", "aov@shopify", "sessions@ga4"]],
      ["dashboard-numbers-google-ads", ["spend@google-ads", "ctr@google-ads"]],
      ["dashboard-numbers-meta-ads", ["spend@meta-ads", "ctr@meta-ads"]],
      ["dashboard-trend", ["revenue@shopify"]],
      // Shares of a total are a blend's to draw: until there's one, a bar per source.
      ["dashboard-spend", ["spend@google-ads", "spend@meta-ads"]],
      [
        "dashboard-campaigns-google-ads",
        ["spend@google-ads", "clicks@google-ads", "ctr@google-ads", "cost_per_click@google-ads"],
      ],
      [
        "dashboard-campaigns-meta-ads",
        ["spend@meta-ads", "clicks@meta-ads", "ctr@meta-ads", "cost_per_click@meta-ads"],
      ],
      ["dashboard-targets", "targets"],
    ]);
    const modules = tab?.modules ?? [];
    expect(modules[1]).toMatchObject({ title: "Google Ads", spark: true, targets: true });
    expect(modules[4]).toMatchObject({ chart: "bar", stacked: true, breakdown: "platform" });
    // A campaigns table per source, so its totals never add two; its sort follows its source.
    expect(modules[5]).toMatchObject({
      title: "Top campaigns · Google Ads",
      sort: { by: "spend@google-ads", direction: "desc" },
      limit: 10,
      width: "two_thirds",
    });
  });

  it("puts an accepted ready-made blend where the total it stands for was", () => {
    const def = dashboardDefinition({
      brandType: "online_store",
      dimensions: [],
      sources: brand(["total_ad_spend", "mer", "cost_per_order"]),
    });
    expect(checkDefinition(def).ok).toBe(true);
    const modules = def.tabs[0]?.modules ?? [];
    expect(metricsOf(modules.slice(0, 3))).toEqual([
      [
        "dashboard-numbers",
        [
          "revenue@shopify",
          "orders@shopify",
          "aov@shopify",
          "sessions@ga4",
          "blend.total_ad_spend",
          "blend.mer",
          "blend.cost_per_order",
        ],
      ],
      ["dashboard-numbers-google-ads", ["ctr@google-ads"]],
      ["dashboard-numbers-meta-ads", ["ctr@meta-ads"]],
    ]);
    // The blend split by platform is its parts: the donut stays a donut.
    expect(modules.find((m) => m.id === "dashboard-spend")).toMatchObject({
      chart: "donut",
      metrics: ["blend.total_ad_spend"],
    });
  });

  it("drops a module no source answers, and keeps every starter valid", () => {
    const nothing: StarterSources = { keys: () => [], name: (s) => s };
    const def = dashboardDefinition({ brandType: "both", dimensions: [], sources: nothing });
    expect(metricsOf(def.tabs[0]?.modules ?? [])).toEqual([["dashboard-targets", "targets"]]);
    for (const sources of [brand(), brand(["total_ad_spend", "mer"]), nothing]) {
      for (const brandType of ["online_store", "lead_generation", "both"] as const) {
        const all = starterDefinition(STARTERS, { brandType, dimensions: ["channel"], sources });
        const checked = checkDefinition(all);
        expect(checked.ok ? [] : checked.problems).toEqual([]);
      }
    }
  });

  it("keeps every source's row in one table by platform", () => {
    const def = starterDefinition(
      STARTERS.filter((s) => s.key === "summary"),
      { brandType: "online_store", dimensions: [], sources: brand() },
    );
    const paid = def.tabs[0]?.modules.find((m) => m.id === "summary-paid");
    expect(paid).toMatchObject({
      rows: { breakdown: "platform" },
      metrics: [
        "spend@google-ads",
        "spend@meta-ads",
        "clicks@google-ads",
        "clicks@meta-ads",
        "ctr@google-ads",
        "ctr@meta-ads",
        "revenue@shopify",
        "orders@shopify",
      ],
      totals: true,
    });
  });
});
