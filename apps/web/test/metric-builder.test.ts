import { describe, expect, it } from "vitest";
import type { MetricNode } from "@backcast/core/custom-metrics";
import {
  builderProblems,
  definitionText,
  draftDefinition,
  draftSteps,
  emptyDraft,
  metricChangeLines,
  whereFor,
  type BuilderDraft,
} from "../lib/metric-builder.ts";

const draft = (over: Partial<BuilderDraft>): BuilderDraft => ({
  ...emptyDraft(),
  key: "purchase_rate",
  label: "Purchase rate",
  unit: "percent",
  ...over,
});
const labels = {
  metrics: new Map([
    ["key_events@ga4", "Key events · Google Analytics"],
    ["sessions@ga4", "Sessions · Google Analytics"],
    ["spend@google-ads", "Spend · Google Ads"],
    ["spend@meta-ads", "Spend · Meta Ads"],
    ["blend.every_spend", "Every spend"],
  ]),
  fields: new Map([["web.event_name", "Event name · Google Analytics"]]),
  sources: new Map([
    ["google-ads", "Google Ads"],
    ["meta-ads", "Meta Ads"],
  ]),
};

describe("the metric builder's drafts", () => {
  it("makes a calculation, scaled for a percentage, and takes it apart again", () => {
    const d = draft({
      how: "calculate",
      left: { kind: "metric", key: "key_events@ga4" },
      op: "divide",
      right: { kind: "metric", key: "sessions@ga4" },
      scale: 100,
    });
    const def = draftDefinition(d);
    expect(def).toEqual({
      kind: "calculated",
      op: "multiply",
      left: {
        kind: "calculated",
        op: "divide",
        left: { kind: "metric", key: "key_events@ga4" },
        right: { kind: "metric", key: "sessions@ga4" },
      },
      right: { kind: "number", value: 100 },
    });
    expect(draftSteps(def)).toMatchObject({
      how: "calculate",
      left: d.left,
      op: "divide",
      right: d.right,
      scale: 100,
    });
    expect(definitionText(def, labels)).toBe(
      "(Key events · Google Analytics ÷ Sessions · Google Analytics) × 100",
    );
  });

  it("makes a filter with each source's conditions, and words it per source", () => {
    const where = whereFor(["google-ads", "meta-ads"], []);
    expect(where.map((w) => w.source)).toEqual(["google-ads", "meta-ads"]);
    const d = draft({
      how: "filter",
      of: "blend.every_spend",
      where: where.map((w) => ({
        ...w,
        conditions: [{ field: "campaign_name", op: "contains", value: " brand " }],
      })),
    });
    const def = draftDefinition(d);
    expect(def).toEqual({
      kind: "filtered",
      of: { kind: "metric", key: "blend.every_spend" },
      where: [
        {
          source: "google-ads",
          match: "all",
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        },
        {
          source: "meta-ads",
          match: "all",
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        },
      ],
    });
    expect(definitionText(def, labels)).toBe(
      "Every spend where for Google Ads, Campaign name contains “brand”; for Meta Ads, Campaign name contains “brand”",
    );
    // A source the metric no longer reads is dropped; one kept keeps its conditions.
    expect(whereFor(["meta-ads"], d.where)).toEqual([d.where[1]]);
    expect(draftSteps(def)).toMatchObject({ how: "filter", of: "blend.every_spend" });
  });

  it("can't take apart steps it doesn't make", () => {
    const deep: MetricNode = {
      kind: "calculated",
      op: "add",
      left: {
        kind: "calculated",
        op: "divide",
        left: { kind: "metric", key: "a@ga4" },
        right: { kind: "metric", key: "b@ga4" },
      },
      right: { kind: "metric", key: "c@ga4" },
    };
    expect(draftSteps(deep)).toBeNull();
  });

  it("says what's missing before the server checks it", () => {
    expect([...builderProblems(draft({ label: " ", key: "Bad" }), true).keys()]).toEqual([
      "label",
      "key",
      "left",
      "right",
    ]);
    expect(
      builderProblems(
        draft({
          left: { kind: "number", value: "2" },
          right: { kind: "number", value: "0" },
        }),
        true,
      ).get("right"),
    ).toBe("Can't divide by 0.");
    expect(
      builderProblems(
        draft({
          how: "filter",
          of: "spend@google-ads",
          where: [
            {
              source: "google-ads",
              match: "all",
              conditions: [{ field: "campaign_name", op: "contains", value: "" }],
            },
          ],
        }),
        false,
      ),
    ).toEqual(new Map([["where.0.0", "Type a value."]]));
  });

  it("words a change log", () => {
    const describe = (n: MetricNode) => definitionText(n, labels);
    const def = draftDefinition(
      draft({
        left: { kind: "metric", key: "spend@google-ads" },
        op: "multiply",
        right: { kind: "number", value: "2" },
      }),
    );
    expect(
      metricChangeLines(
        {
          action: "created",
          metric: { label: "Double", unit: "currency", direction: "up", definition: def },
        },
        describe,
      ),
    ).toEqual(["Made “Double”: Spend · Google Ads × 2"]);
    expect(
      metricChangeLines(
        {
          action: "edited",
          changes: {
            label: { from: "Double", to: "Twice" },
            unit: { from: "currency", to: "ratio" },
          },
        },
        describe,
      ),
    ).toEqual(["Renamed from “Double” to “Twice”", "Changed from an amount to a ratio"]);
  });
});
