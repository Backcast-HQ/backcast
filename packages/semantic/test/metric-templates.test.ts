// Metric templates (ADR 0045, amended at build): every variant builds a custom metric a person
// could build by hand, for every set of ad platforms a person can tick, and fits a brand only when
// it has the sources the variant reads.
import { CustomMetricInput, CustomMetricKey, MAX_METRIC_NODES, metricRefs } from "@backcast/core";
import { describe, expect, it } from "vitest";
import {
  checkSourcedTree,
  fitTemplates,
  METRIC_TEMPLATE_GROUPS,
  METRIC_TEMPLATES,
  metricTemplate,
  minPlatforms,
  templateMetric,
  templatePlatforms,
  type MetricTemplate,
} from "../src/index.ts";
import { metricDefinition } from "../src/catalog.ts";
import { parseSourcedKey, sourcedKeyProblem } from "../src/sources.ts";

/** The demo brand's connections (packages/demo). */
const DEMO_PROVIDERS = ["google-ads", "meta-ads", "gsc", "ga4", "klaviyo", "shopify", "youtube"];

function tpl(id: string): MetricTemplate {
  const t = metricTemplate(id);
  if (!t) throw new Error(`no template ${id}`);
  return t;
}

/** Every non-empty subset of a list. */
// Every set of ad platforms is 2^n sets, which grows with each connector and timed out CI.
// These cover what can differ: each platform alone, each pair, each set missing one, and
// all of them, so every size boundary and every platform's presence and absence is checked.
function tickableSets<T>(list: readonly T[]): T[][] {
  const sets: T[][] = list.map((x) => [x]);
  list.forEach((x, i) => list.slice(i + 1).forEach((y) => sets.push([x, y])));
  if (list.length > 2) list.forEach((x) => sets.push(list.filter((y) => y !== x)));
  if (list.length > 1) sets.push([...list]);
  const seen = new Set<string>();
  return sets.filter((s) => {
    const k = s.join(",");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

describe("METRIC_TEMPLATES", () => {
  it("has a unique id that's a custom metric key, and a known group", () => {
    const ids = METRIC_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of METRIC_TEMPLATES) {
      expect(CustomMetricKey.safeParse(t.id).success, t.id).toBe(true);
      expect(METRIC_TEMPLATE_GROUPS).toContain(t.group);
    }
  });

  it("names each variant by its source", () => {
    for (const t of METRIC_TEMPLATES) expect(t.label, t.id).toMatch(/\(.+\)$/);
  });

  it.each(METRIC_TEMPLATES.map((t) => [t.id, t] as const))(
    "%s validates for each mix of ad platforms that can be ticked",
    (_id, t) => {
      const can = templatePlatforms(t);
      const sets = can.length === 0 ? [[]] : tickableSets(can);
      for (const ticked of sets) {
        const built = templateMetric(t, ticked);
        if (ticked.length < minPlatforms(t)) {
          expect(built).toHaveProperty("problem");
          continue;
        }
        // Each platform is a step on each side it's added on: past the limit, the template says so.
        const sides = [t.numerator, t.denominator].filter((s) => s && "platforms" in s).length;
        const fixed = (t.denominator ? 1 : 0) + (t.times ? 2 : 0);
        const keyed = [t.numerator, t.denominator].reduce(
          (n, s) => (s && "keys" in s ? n + 2 * s.keys.length - 1 : n),
          0,
        );
        if (sides * (2 * ticked.length - 1) + keyed + fixed > MAX_METRIC_NODES) {
          expect(built).toMatchObject({ problem: expect.stringMatching(/^Too many ad platforms/) });
          continue;
        }
        if ("problem" in built)
          throw new Error(`${t.id} with ${ticked.join(",")}: ${built.problem}`);
        // The same schema and checks as a metric built by hand.
        expect(CustomMetricInput.parse(built.metric)).toEqual(built.metric);
        expect(checkSourcedTree(built.metric)).not.toHaveProperty("problem");
        for (const key of metricRefs(built.metric.definition)) {
          expect(sourcedKeyProblem(key), key).toBeNull();
          const metric = metricDefinition(parseSourcedKey(key)?.metric ?? "");
          // Only listed inputs: never a rate, never an internal intermediate.
          expect(metric?.aggregation, key).not.toBe("ratio");
          expect(metric && "internal" in metric ? metric.internal : undefined, key).toBeFalsy();
        }
      }
    },
  );

  it("validates every variant the demo brand can use, with its ad platforms ticked", () => {
    const fits = fitTemplates(DEMO_PROVIDERS);
    const usable = fits.filter((f) => f.missing.length === 0 && f.missingPlatforms === 0);
    // Everything but HubSpot's, Recharge's and Omnisend's: the demo has none of them.
    expect(fits.filter((f) => !usable.includes(f)).map((f) => f.template.id)).toEqual([
      "cost_per_lead_hubspot",
      "revenue_per_charge_recharge",
      "revenue_per_sms_omnisend",
      "sms_placed_order_rate_omnisend",
    ]);
    for (const { template, platforms } of usable) {
      const built = templateMetric(template, platforms);
      expect(built, template.id).toHaveProperty("metric");
    }
  });
});

describe("templateMetric", () => {
  const roas = tpl("roas_shopify");

  it("divides the store's sales by the ticked platforms' spend, added up", () => {
    expect(templateMetric(roas, ["meta-ads", "google-ads"])).toEqual({
      metric: {
        key: "roas_shopify",
        label: "ROAS (Shopify sales)",
        unit: "ratio",
        direction: "up",
        definition: {
          kind: "calculated",
          op: "divide",
          left: { kind: "metric", key: "revenue@shopify" },
          right: {
            kind: "calculated",
            op: "add",
            left: { kind: "metric", key: "spend@google-ads" },
            right: { kind: "metric", key: "spend@meta-ads" },
          },
        },
      },
    });
  });

  it("multiplies a rate after dividing the sums", () => {
    const ctr = templateMetric(tpl("ctr_ad_platforms"), ["meta-ads"]);
    expect(ctr).toEqual({
      metric: expect.objectContaining({
        unit: "percent",
        definition: {
          kind: "calculated",
          op: "multiply",
          left: {
            kind: "calculated",
            op: "divide",
            left: { kind: "metric", key: "clicks@meta-ads" },
            right: { kind: "metric", key: "impressions@meta-ads" },
          },
          right: { kind: "number", value: 100 },
        },
      }),
    });
  });

  it("keeps the person's name and key", () => {
    const built = templateMetric(roas, ["meta-ads"], { label: "Blended ROAS", key: "blended" });
    expect(built).toHaveProperty("metric.label", "Blended ROAS");
    expect(built).toHaveProperty("metric.key", "blended");
  });

  it("refuses no platform, a platform it can't add up, and a total of one", () => {
    expect(templateMetric(roas, [])).toHaveProperty("problem");
    expect(templateMetric(roas, ["shopify"])).toEqual({
      problem: "ROAS (Shopify sales) can't add up shopify",
    });
    expect(templateMetric(tpl("total_ad_spend"), ["meta-ads"])).toHaveProperty("problem");
    expect(templateMetric(tpl("total_ad_spend"), ["meta-ads", "google-ads"])).toHaveProperty(
      "metric",
    );
  });

  it("offers only the platforms with every input it reads", () => {
    // Every platform with spend has impressions; MNTN reports no clicks (ADR 0051), and leads are
    // another matter.
    expect(templatePlatforms(tpl("cpm_ad_platforms"))).toEqual(
      templatePlatforms(tpl("total_ad_spend")),
    );
    expect(templatePlatforms(tpl("cpc_ad_platforms"))).toEqual(
      templatePlatforms(tpl("total_ad_spend")).filter((p) => p !== "mntn"),
    );
    expect(templatePlatforms(tpl("aov_shopify"))).toEqual([]);
  });
});

describe("fitTemplates", () => {
  it("says which sources a brand lacks, and ticks the ad platforms it has", () => {
    const fits = new Map(fitTemplates(["shopify", "meta-ads"]).map((f) => [f.template.id, f]));
    expect(fits.get("roas_shopify")).toMatchObject({
      missing: [],
      missingPlatforms: 0,
      platforms: ["meta-ads"],
    });
    expect(fits.get("roas_ga4")).toMatchObject({ missing: ["ga4"], platforms: ["meta-ads"] });
    expect(fits.get("conversion_rate_shopify")).toMatchObject({ missing: ["ga4"] });
    expect(fits.get("total_ad_spend")).toMatchObject({ missing: [], missingPlatforms: 1 });
    expect(fits.get("click_rate_klaviyo")).toMatchObject({ missing: ["klaviyo"], platforms: [] });
    expect(fits.get("revenue_per_sms_omnisend")).toMatchObject({ missing: ["omnisend"] });
  });

  it("needs an ad platform for a template that reads spend", () => {
    const fits = new Map(fitTemplates(["shopify"]).map((f) => [f.template.id, f]));
    expect(fits.get("roas_shopify")).toMatchObject({ missing: [], missingPlatforms: 1 });
    expect(fits.get("aov_shopify")).toMatchObject({ missing: [], missingPlatforms: 0 });
  });
});
