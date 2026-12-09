import { describe, expect, it } from "vitest";
import { describeTarget, newTargetForm, targetValue, targetValueField } from "../lib/targets.ts";

const ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de0aa";
const form = (over: Record<string, string> = {}) => ({
  slug: "demo",
  clientId: ID,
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

  it("shows a target to the client only with the box ticked", () => {
    const unticked = newTargetForm.safeParse(form({ visibility: "client" }));
    expect(unticked.error?.issues[0]?.message).toBe(
      "Tick the box to confirm the client will see this target.",
    );
    expect(newTargetForm.safeParse(form({ visibility: "client", clientSees: "yes" })).success).toBe(
      true,
    );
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
