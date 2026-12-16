import { describe, expect, it, vi } from "vitest";
import type { MetricNames } from "../lib/report-view.ts";
import type { MetricNode } from "@backcast/core";
import { isCumulative } from "../lib/target-progress.ts";
import {
  describeProgress,
  describeTarget,
  isBlendTarget,
  newTargetForm,
  partsText,
  targetKeyAllowed,
  targetValue,
  targetValueField,
} from "../lib/targets.ts";

const ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de0aa";
const form = (over: Record<string, string> = {}) => ({
  slug: "demo",
  brandId: ID,
  engagementId: ID,
  metricKey: "revenue",
  rule: "reach",
  period: "month",
  value: "25,000",
  validFrom: "2026-12-01",
  visibility: "internal",
  ...over,
});

describe("target wording", () => {
  it("says a target in words, in the metric's units", () => {
    expect(
      describeTarget(
        { metricKey: "revenue", rule: "reach", period: "month", value: "25000.000000" },
        "USD",
        "en-US",
      ),
    ).toBe("Reach $25,000 revenue each month");
    expect(targetValue("ctr", "2.5", "USD", "en-US")).toBe("2.50%");
    expect(targetValue("roas", "4", "USD", "en-US")).toBe("4.00×");
    expect(targetValue("orders", "1200.000000", "USD", "en-US")).toBe("1,200");
    // Set values aren't rounded the way tiles are.
    expect(targetValue("revenue", "1234.400000", "USD", "en-US")).toBe("$1,234.40");
    expect(targetValue("keywords_top_10", "12500.5", "USD", "en-US")).toBe("12,500.5");
    // Set values aren't rounded the way tiles are.
    expect(targetValue("revenue", "1234.400000", "USD", "en-US")).toBe("$1,234.40");
    expect(targetValue("keywords_top_10", "12500.5", "USD", "en-US")).toBe("12,500.5");
  });

  it("says when a target has no value yet", () => {
    expect(
      describeTarget(
        { metricKey: "spend", rule: "stay_below", period: "quarter", value: null },
        "USD",
      ),
    ).toBe("Stay below a spend target each quarter, from a later day");
  });
});

describe("the new-target form", () => {
  it("takes a catalog metric and a plain number", () => {
    const parsed = newTargetForm.parse(form());
    expect(parsed).toMatchObject({ metricKey: "revenue", value: "25000" });
  });

  it("refuses a metric the catalog doesn't have", () => {
    const parsed = newTargetForm.safeParse(form({ metricKey: "made_up" }));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("Pick a metric from the list.");
  });

  it("shares a target only with the box ticked", () => {
    const unticked = newTargetForm.safeParse(form({ visibility: "shared" }));
    expect(unticked.error?.issues[0]?.message).toBe(
      "Tick the box to confirm this target will be shared.",
    );
    expect(
      newTargetForm.safeParse(form({ visibility: "shared", confirmShare: "yes" })).success,
    ).toBe(true);
  });

  it("needs exactly one of an engagement and an effort", () => {
    expect(newTargetForm.safeParse(form({ effortId: ID })).success).toBe(false);
  });

  it("refuses values that aren't numbers", () => {
    expect(targetValueField.safeParse("1e5").success).toBe(false);
    expect(targetValueField.safeParse("12 500.5").data).toBe("12500.5");
  });

  it("takes commas that group thousands, never a decimal comma", () => {
    expect(targetValueField.safeParse("25,000").data).toBe("25000");
    expect(targetValueField.safeParse("1,234,567.89").data).toBe("1234567.89");
    for (const v of ["2,5", "1.234,5", "12,50", "1,2345"]) {
      expect(targetValueField.safeParse(v).success).toBe(false);
    }
  });
});

describe("describeProgress", () => {
  const span = { from: "2026-11-01", to: "2026-11-30" };
  const t = { metricKey: "revenue" };

  it("says the value so far, the days, and where pace would put it", () => {
    expect(
      describeProgress(
        {
          kind: "measured",
          span,
          measured: { from: "2026-11-01", to: "2026-11-15" },
          actual: "13000",
          value: "25000",
          cumulative: true,
          progress: { status: "on_track", expected: 12500 },
        },
        t,
        "USD",
        "en-US",
      ),
    ).toMatch(/^\$13,000 of \$25,000 so far, Nov 1\s–\s15\. \$12,500 by now is on pace\.$/);
  });

  it("says a target's period was removed, or can't be judged when partly removed", () => {
    const view = {
      kind: "unmeasured",
      reason: "data_retention",
      months: 13,
      removedBefore: "2025-12-01",
    } as const;
    expect(describeProgress({ ...view, whole: true }, t, "USD")).toBe(
      "Removed by the data retention setting (13 months).",
    );
    expect(describeProgress({ ...view, whole: false }, t, "USD", "en-US")).toBe(
      "Days before Dec 1, 2025 were removed by the data retention setting (13 months), so this period can't be judged.",
    );
  });

  it("gives a finished period's total, and a rate against its target", () => {
    const done = {
      kind: "measured",
      span,
      measured: span,
      actual: "26100.5",
      value: "25000",
      cumulative: true,
      progress: { status: "met", expected: 25000 },
    } as const;
    expect(describeProgress(done, t, "USD", "en-US")).toMatch(
      /^\$26,101 of \$25,000, Nov 1\s–\s30\.$/,
    );
    expect(
      describeProgress(
        {
          ...done,
          actual: "3.9",
          value: "4",
          cumulative: false,
          progress: { status: "missed", expected: null },
        },
        { metricKey: "roas" },
        "USD",
        "en-US",
      ),
    ).toMatch(/^3\.90× against 4\.00×, Nov 1\s–\s30\.$/);
  });

  it("says why there's nothing to judge", () => {
    expect(describeProgress({ kind: "unmeasured", reason: "efforts" }, t, "USD")).toBe(
      "Progress on efforts isn't measured yet.",
    );
    expect(
      describeProgress(
        {
          kind: "measured",
          span,
          measured: null,
          actual: null,
          value: "25000",
          cumulative: true,
          progress: { status: "no_data", expected: 0 },
        },
        t,
        "USD",
        "en-US",
      ),
    ).toBe("Starts Nov 1.");
  });
});

describe("targets on a source or a blend (ADR 0042)", () => {
  const blend: MetricNames = new Map([
    [
      "blend.total_ad_spend",
      {
        key: "blend.total_ad_spend",
        label: "Total ad spend",
        name: "Total ad spend",
        unit: "currency",
        direction: "neutral",
        blend: true,
      },
    ],
  ]);

  it("names the one source, or the team's blend by its label", () => {
    expect(
      describeTarget(
        { metricKey: "spend@meta-ads", rule: "stay_below", period: "month", value: "5000" },
        "USD",
        "en-US",
      ),
    ).toBe("Stay below $5,000 spend from Meta Ads each month");
    expect(
      describeTarget(
        { metricKey: "blend.total_ad_spend", rule: "stay_below", period: "month", value: "9000" },
        "USD",
        "en-US",
        blend,
      ),
    ).toBe("Stay below $9,000 Total ad spend each month");
    expect(targetValue("roas@meta-ads", "4", "USD", "en-US")).toBe("4.00×");
    expect(isBlendTarget("blend.total_ad_spend")).toBe(true);
    expect(isBlendTarget("spend@meta-ads")).toBe(false);
  });

  it("takes sourced keys and blends with the flag on, and never a bare key then", () => {
    expect(targetKeyAllowed("spend@meta-ads", true)).toBe(true);
    expect(targetKeyAllowed("blend.total_ad_spend", true)).toBe(true);
    expect(targetKeyAllowed(`custom.calls@${ID}`, true)).toBe(true);
    expect(targetKeyAllowed("spend", true)).toBe(false);
    // Ad spend over GA4's leads has no one source: only a blend answers it.
    expect(targetKeyAllowed("cost_per_lead@google-ads", true)).toBe(false);
    expect(targetKeyAllowed("thruplays@google-ads", true)).toBe(false);
    // With the flag off, as before: catalog keys only.
    expect(targetKeyAllowed("spend", false)).toBe(true);
    expect(targetKeyAllowed("spend@meta-ads", false)).toBe(false);
    expect(targetKeyAllowed("blend.total_ad_spend", false)).toBe(false);
  });

  it("takes a custom metric's key only with custom metrics on (ADR 0044)", () => {
    vi.stubEnv("BACKCAST_CUSTOM_METRICS", "off");
    expect(targetKeyAllowed("metric.brand_spend@google-ads", true)).toBe(false);
    vi.stubEnv("BACKCAST_CUSTOM_METRICS", "on");
    expect(targetKeyAllowed("metric.brand_spend@google-ads", true)).toBe(true);
    expect(targetKeyAllowed("metric.brand_spend@google-ads", false)).toBe(false);
    expect(targetKeyAllowed("metric.Brand@google-ads", true)).toBe(false);
    vi.unstubAllEnvs();
  });

  it("says why a bare key on several sources isn't measured", () => {
    expect(
      describeProgress(
        { kind: "unmeasured", reason: "source_required", sources: ["google-ads", "meta-ads"] },
        { metricKey: "spend" },
        "USD",
        "en-US",
      ),
    ).toBe(
      "This read Google Ads and Meta Ads added together. Backcast doesn't add sources on its own: accept a blend on the Fields page to keep the total, or set this target on one source.",
    );
  });

  it("lists a blend's parts with their values, an empty part as no data", () => {
    const view = {
      kind: "measured",
      parts: [
        { key: "spend@google-ads", value: "1200" },
        { key: "spend@meta-ads", value: null },
      ],
    };
    expect(partsText(view, "USD", "en-US", blend)).toBe(
      "Spend · Google Ads $1,200, Spend · Meta Ads no data",
    );
    expect(partsText({ kind: "measured" }, "USD")).toBeNull();
  });

  it("paces a sum of amounts, never a ratio", () => {
    expect(isCumulative("spend@meta-ads")).toBe(true);
    expect(isCumulative("roas@meta-ads")).toBe(false);
    expect(
      isCumulative("blend.x", { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] }),
    ).toBe(true);
    expect(
      isCumulative("blend.x", {
        kind: "ratio",
        numerator: ["spend@meta-ads"],
        denominator: ["clicks@meta-ads"],
        multiplier: 1,
      }),
    ).toBe(false);
  });

  it("paces a custom metric that adds up over days, never a rate it makes (ADR 0044)", () => {
    const metric = (key: string): MetricNode => ({ kind: "metric", key });
    const num = (value: number): MetricNode => ({ kind: "number", value });
    const filtered: MetricNode = {
      kind: "filtered",
      of: metric("spend@google-ads"),
      where: [
        {
          source: "google-ads",
          match: "all",
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
        },
      ],
    };
    const custom = new Map<string, MetricNode>([
      ["metric.brand@google-ads", filtered],
      [
        "metric.doubled@google-ads",
        {
          kind: "calculated",
          op: "multiply",
          left: metric("metric.brand@google-ads"),
          right: num(2),
        },
      ],
      [
        "metric.cpc@google-ads",
        {
          kind: "calculated",
          op: "divide",
          left: metric("spend@google-ads"),
          right: metric("clicks@google-ads"),
        },
      ],
      [
        "metric.net@google-ads",
        {
          kind: "calculated",
          op: "subtract",
          left: metric("spend@google-ads"),
          right: metric("metric.brand@google-ads"),
        },
      ],
      [
        "metric.loop@google-ads",
        {
          kind: "calculated",
          op: "multiply",
          left: metric("metric.loop@google-ads"),
          right: num(1),
        },
      ],
    ]);
    expect(isCumulative("metric.brand@google-ads", undefined, custom)).toBe(true);
    expect(isCumulative("metric.doubled@google-ads", undefined, custom)).toBe(true);
    expect(isCumulative("metric.net@google-ads", undefined, custom)).toBe(true);
    expect(isCumulative("metric.cpc@google-ads", undefined, custom)).toBe(false);
    expect(isCumulative("metric.loop@google-ads", undefined, custom)).toBe(false);
    expect(isCumulative("metric.unknown@google-ads", undefined, custom)).toBe(false);
    // A calculated blend by its steps, through the custom metrics it reads.
    expect(
      isCumulative(
        "blend.all",
        {
          kind: "calculated",
          definition: {
            kind: "calculated",
            op: "add",
            left: metric("metric.brand@google-ads"),
            right: metric("spend@meta-ads"),
          },
        },
        custom,
      ),
    ).toBe(true);
  });
});
