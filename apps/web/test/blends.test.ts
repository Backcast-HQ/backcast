import { describe, expect, it } from "vitest";
import {
  blendDraftProblems,
  blendUnit,
  changeLines,
  draftDefinition,
  draftOf,
  formulaText,
  pickable,
  type PartOption,
} from "../lib/blends.ts";

const labels = new Map([
  ["spend@google-ads", "Spend · Google Ads"],
  ["spend@meta-ads", "Spend · Meta Ads"],
  ["orders@shopify", "Orders · Shopify"],
]);
const option = (key: string, unit: PartOption["unit"]): PartOption => ({
  key,
  label: labels.get(key) ?? key,
  metric: "m",
  source: "s",
  unit,
});
const units = new Map<string, PartOption["unit"]>([
  ["spend@google-ads", "currency"],
  ["spend@meta-ads", "currency"],
  ["revenue@shopify", "currency"],
  ["orders@shopify", "count"],
]);
const unitOf = (k: string) => units.get(k) ?? "count";

describe("the Fields page's blend helpers", () => {
  it("says what a blend is made of", () => {
    expect(
      formulaText({ kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] }, labels),
    ).toBe("Spend · Google Ads + Spend · Meta Ads");
    expect(
      formulaText(
        {
          kind: "ratio",
          numerator: ["spend@google-ads", "spend@meta-ads"],
          denominator: ["orders@shopify"],
          multiplier: 1000,
        },
        labels,
      ),
    ).toBe("(Spend · Google Ads + Spend · Meta Ads) ÷ Orders · Shopify × 1,000");
    // A part the brand no longer offers is shown by its key.
    expect(formulaText({ kind: "sum", parts: ["spend@tiktok-ads"] }, labels)).toBe(
      "spend@tiktok-ads",
    );
  });

  it("shows a value in its unit", () => {
    expect(blendUnit({ kind: "sum", parts: ["orders@shopify"] }, unitOf)).toBe("count");
    const ratio = (numerator: string, denominator: string, multiplier = 1) =>
      blendUnit(
        { kind: "ratio", numerator: [numerator], denominator: [denominator], multiplier },
        unitOf,
      );
    expect(ratio("spend@meta-ads", "orders@shopify")).toBe("currency");
    expect(ratio("revenue@shopify", "spend@meta-ads")).toBe("ratio");
    expect(ratio("orders@shopify", "orders@shopify", 100)).toBe("percent");
  });

  it("puts each change in words", () => {
    expect(
      changeLines(
        {
          action: "edited",
          changes: {
            label: { from: "Spend", to: "Ad spend" },
            direction: { from: "neutral", to: "down" },
            kind: { from: "sum", to: "ratio" },
            added: [{ side: "denominator", key: "orders@shopify" }],
            removed: [{ side: "parts", key: "spend@meta-ads" }],
          },
        },
        labels,
      ),
    ).toEqual([
      "Renamed from “Spend” to “Ad spend”",
      "Changed “Neither” to “Down is good”",
      "Changed from a sum to a ratio",
      "Added Orders · Shopify to the denominator",
      "Removed Spend · Meta Ads",
    ]);
    expect(changeLines({ action: "archived" }, labels)).toEqual(["Archived"]);
    expect(changeLines({ action: "restored" }, labels)).toEqual(["Restored"]);
  });

  it("keeps both kinds' parts in a draft, and saves only its kind's", () => {
    const draft = {
      ...draftOf(null),
      label: "CPA",
      key: "cpa",
      parts: ["spend@meta-ads"],
      kind: "ratio" as const,
      numerator: ["spend@meta-ads"],
      denominator: ["orders@shopify"],
    };
    expect(draftDefinition(draft)).toEqual({
      kind: "ratio",
      numerator: ["spend@meta-ads"],
      denominator: ["orders@shopify"],
      multiplier: 1,
    });
    expect(draftDefinition({ ...draft, kind: "sum" })).toEqual({
      kind: "sum",
      parts: ["spend@meta-ads"],
    });
  });

  it("finds a draft's problems by control", () => {
    const empty = blendDraftProblems(draftOf(null), true);
    expect(Object.fromEntries(empty)).toEqual({
      label: "can't be empty",
      key: "can't be empty",
      parts: "needs at least one part",
    });
    const ratio = { ...draftOf(null), label: "x", key: "Bad Key", kind: "ratio" as const };
    expect([...blendDraftProblems(ratio, true).keys()]).toEqual([
      "key",
      "numerator",
      "denominator",
    ]);
    // An edit keeps its key, so it isn't checked.
    expect(
      blendDraftProblems({ ...ratio, numerator: ["a@b"], denominator: ["c@d"] }, false).size,
    ).toBe(0);
  });

  it("offers a side only parts of its unit it doesn't have yet", () => {
    const options = [
      option("spend@google-ads", "currency"),
      option("spend@meta-ads", "currency"),
      option("orders@shopify", "count"),
    ];
    expect(pickable(options, []).map((o) => o.key)).toHaveLength(3);
    expect(pickable(options, ["spend@google-ads"]).map((o) => o.key)).toEqual(["spend@meta-ads"]);
    expect(pickable(options, ["orders@shopify"])).toEqual([]);
  });
});
