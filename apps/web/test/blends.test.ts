import { describe, expect, it } from "vitest";
import { blendUnit, changeLines, formulaText, type PartOption } from "../lib/blends.ts";

const labels = new Map([
  ["spend@google-ads", "Spend · Google Ads"],
  ["spend@meta-ads", "Spend · Meta Ads"],
  ["orders@shopify", "Orders · Shopify"],
]);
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
});
