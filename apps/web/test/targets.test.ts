import { describe, expect, it } from "vitest";
import {
  describeProgress,
  describeTarget,
  newTargetForm,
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

  it("says a target's period was removed, or cut short, by data retention", () => {
    expect(
      describeProgress({ kind: "unmeasured", reason: "data_retention", months: 13 }, t, "USD"),
    ).toBe("Removed by your data retention setting (13 months).");
    expect(
      describeProgress(
        {
          kind: "measured",
          span: { from: "2025-06-01", to: "2026-05-31" },
          measured: { from: "2025-06-01", to: "2025-11-30" },
          actual: "13000",
          value: "25000",
          cumulative: true,
          progress: { status: "off_track", expected: null },
          removed: { months: 13, removedBefore: "2025-12-01" },
        },
        t,
        "USD",
        "en-US",
      ),
    ).toMatch(
      /so far, Jun 1\s–\sNov 30\. Days before Dec 1, 2025 were removed by your data retention setting \(13 months\), so they aren't counted\.$/,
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
