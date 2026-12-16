import { describe, expect, it } from "vitest";
import {
  CustomMetric,
  CustomMetricChangeDetail,
  CustomMetricDefinition,
  CustomMetricInput,
  diffCustomMetric,
  MAX_METRIC_NODES,
  metricRefs,
  sameTree,
  type CustomMetricEdit,
  type MetricNode,
} from "../src/custom-metrics.ts";
import {
  customMetricQueryKey,
  isCustomMetricQueryKey,
  parseCustomMetricQueryKey,
} from "../src/metric-key.ts";

const SHEET = "6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5f";
const metric = (key: string): MetricNode => ({ kind: "metric", key });
const divide = (left: MetricNode, right: MetricNode): MetricNode => ({
  kind: "calculated",
  op: "divide",
  left,
  right,
});
const purchases: MetricNode = {
  kind: "filtered",
  of: metric("key_events@ga4"),
  where: [
    {
      source: "ga4",
      match: "all",
      when: [{ field: "web.event_name", op: "is", value: "purchase" }],
    },
  ],
};
const rate: CustomMetricEdit = {
  label: "Purchase rate",
  unit: "percent",
  direction: "up",
  definition: {
    kind: "calculated",
    op: "multiply",
    left: divide(metric("metric.purchases@ga4"), metric("sessions@ga4")),
    right: { kind: "number", value: 100 },
  },
};

describe("custom metric keys", () => {
  it("asks for a custom metric as metric.<key>@<source>, or metric.<key> across sources, apart from a sheet's custom. column", () => {
    for (const k of [
      "metric.purchases@ga4",
      "metric.cpa_2@meta-ads",
      `metric.calls@${SHEET}`,
      "metric.purchases",
    ]) {
      expect(isCustomMetricQueryKey(k), k).toBe(true);
    }
    for (const k of [
      "metric.Purchases@ga4",
      "metric.purchases@",
      "metric.",
      "metric.purchases@GA4",
      "metric.purchases@ga4@x",
      "custom.purchases@ga4",
      "purchases@ga4",
      "blend.purchases",
      "metric._x@ga4",
    ]) {
      expect(isCustomMetricQueryKey(k), k).toBe(false);
    }
    expect(parseCustomMetricQueryKey("metric.purchases@ga4")).toEqual({
      key: "purchases",
      source: "ga4",
    });
    expect(parseCustomMetricQueryKey("metric.purchases")).toEqual({
      key: "purchases",
      source: null,
    });
    expect(parseCustomMetricQueryKey("purchases@ga4")).toBeNull();
    expect(customMetricQueryKey("calls", SHEET)).toBe(`metric.calls@${SHEET}`);
    expect(customMetricQueryKey("paid_cpo", null)).toBe("metric.paid_cpo");
  });
});

describe("custom metric definitions", () => {
  it("filters and calculates over any metric with its source or a custom metric, never a blend's key", () => {
    expect(CustomMetricDefinition.parse(purchases)).toEqual(purchases);
    expect(CustomMetricDefinition.parse(rate.definition)).toEqual(rate.definition);
    for (const key of [
      "ctr@google-ads",
      `custom.offline_leads@${SHEET}`,
      "metric.total_ad_spend",
      "metric.purchases@ga4",
    ]) {
      expect(
        CustomMetricDefinition.safeParse(divide(metric(key), metric("sessions@ga4"))).success,
        key,
      ).toBe(true);
    }
    expect(
      CustomMetricDefinition.safeParse(
        divide(metric("blend.total_ad_spend"), metric("orders@shopify")),
      ).success,
    ).toBe(false);
    // A filter over a calculation, and conditions for two sources of a custom metric across them.
    const filtered: MetricNode = {
      kind: "filtered",
      of: divide(metric("metric.total_ad_spend"), metric("orders@shopify")),
      where: [
        {
          source: "google-ads",
          match: "any",
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        },
        {
          source: "meta-ads",
          match: "all",
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        },
      ],
    };
    expect(CustomMetricDefinition.safeParse(filtered).success).toBe(true);
  });

  it("refuses bare keys, a lone metric or number, no conditions, a source twice and too many steps", () => {
    const deep = (n: number): MetricNode =>
      n <= 1 ? metric("sessions@ga4") : divide(deep(n - 2), metric("sessions@ga4"));
    const bad: unknown[] = [
      divide(metric("sessions"), metric("sessions@ga4")),
      divide(metric("custom.calls"), metric("sessions@ga4")),
      divide(metric("blend.Total"), metric("sessions@ga4")),
      metric("sessions@ga4"),
      { kind: "number", value: 100 },
      { ...purchases, where: [] },
      { ...purchases, where: [{ source: "ga4", match: "all", when: [] }] },
      {
        ...purchases,
        where: [
          { source: "ga4", match: "all", when: [{ field: "campaign_name", op: "is_set" }] },
          { source: "ga4", match: "any", when: [{ field: "campaign_name", op: "is_set" }] },
        ],
      },
      {
        ...purchases,
        where: [{ source: "GA4", match: "all", when: [{ field: "campaign_name", op: "is_set" }] }],
      },
      { kind: "calculated", op: "power", left: metric("a@ga4"), right: metric("b@ga4") },
      {
        kind: "calculated",
        op: "divide",
        left: metric("a@ga4"),
        right: { kind: "number", value: Infinity },
      },
      {
        kind: "calculated",
        op: "divide",
        left: metric("a@ga4"),
        right: { kind: "number", value: 2e9 },
      },
      { kind: "formula", text: "a@ga4 / b@ga4" },
      deep(MAX_METRIC_NODES + 2),
    ];
    for (const d of bad) {
      expect(CustomMetricDefinition.safeParse(d).success, JSON.stringify(d).slice(0, 120)).toBe(
        false,
      );
    }
    expect(CustomMetricDefinition.safeParse(deep(MAX_METRIC_NODES - 1)).success).toBe(true);
  });

  it("lists what a tree reads, each once, in order", () => {
    expect(metricRefs(rate.definition)).toEqual(["metric.purchases@ga4", "sessions@ga4"]);
    expect(metricRefs(divide(metric("a@ga4"), divide(metric("b@ga4"), metric("a@ga4"))))).toEqual([
      "a@ga4",
      "b@ga4",
    ]);
  });

  it("takes a new metric's key, unit and label, and reads one back from the API", () => {
    expect(CustomMetricInput.parse({ ...rate, key: "purchase_rate" })).toMatchObject({
      key: "purchase_rate",
    });
    expect(
      CustomMetricInput.safeParse({ ...rate, key: "purchase_rate", unit: "money" }).success,
    ).toBe(false);
    expect(CustomMetricInput.safeParse({ ...rate, key: "Rate" }).success).toBe(false);
    expect(CustomMetricInput.safeParse({ ...rate, key: "r", label: " " }).success).toBe(false);
    const read = {
      id: "6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5a",
      brand_id: null,
      key: "purchase_rate",
      source: "ga4",
      ...rate,
      archived_at: null,
      created_by: null,
      created_at: "2026-12-15T10:00:00.000Z",
      updated_by: null,
      updated_at: "2026-12-15T10:00:00.000Z",
    };
    expect(CustomMetric.parse(read)).toEqual(read);
  });
});

describe("custom metric change log", () => {
  it("logs what an edit changed, the definition whole, and nothing for no change", () => {
    expect(diffCustomMetric(rate, { ...rate })).toBeNull();
    // Keys written in another order are the same tree.
    const reordered = JSON.parse(
      JSON.stringify(rate.definition, ["right", "left", "op", "kind", "key", "value"]),
    ) as MetricNode;
    expect(sameTree(reordered, rate.definition)).toBe(true);
    expect(diffCustomMetric(rate, { ...rate, definition: reordered })).toBeNull();
    const after: CustomMetricEdit = {
      ...rate,
      label: "Conversion rate",
      unit: "ratio",
      definition: divide(metric("conversions@ga4"), metric("sessions@ga4")),
    };
    const changes = diffCustomMetric(rate, after);
    expect(changes).toEqual({
      label: { from: "Purchase rate", to: "Conversion rate" },
      unit: { from: "percent", to: "ratio" },
      definition: { from: rate.definition, to: after.definition },
    });
    expect(CustomMetricChangeDetail.parse({ action: "edited", changes })).toEqual({
      action: "edited",
      changes,
    });
    expect(CustomMetricChangeDetail.safeParse({ action: "created", metric: rate }).success).toBe(
      true,
    );
    expect(CustomMetricChangeDetail.safeParse({ action: "deleted" }).success).toBe(false);
  });
});
