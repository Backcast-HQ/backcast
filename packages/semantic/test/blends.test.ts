// Blends against the catalog (ADR 0042): which definitions can be stored, and which overlap.
import type { BlendDefinition } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { blendOverlap, checkBlend } from "../src/index.ts";

const SHEET = "00000000-0000-4000-8000-0000000000aa";
const sum = (...parts: string[]): BlendDefinition => ({ kind: "sum", parts });
const ratio = (numerator: string[], denominator: string[], multiplier = 1): BlendDefinition => ({
  kind: "ratio",
  numerator,
  denominator,
  multiplier,
});
const brand = { template: false };
const template = { template: true };

describe("checkBlend", () => {
  it("takes sums of one unit and ratios of sums", () => {
    expect(checkBlend(sum("spend@google-ads", "spend@meta-ads"), brand)).toBeNull();
    expect(
      checkBlend(ratio(["revenue@shopify"], ["spend@meta-ads", "spend@google-ads"]), brand),
    ).toBeNull();
    expect(checkBlend(ratio(["spend@meta-ads"], ["leads@ga4"]), brand)).toBeNull();
    // A ratio's sides may differ: cost per call is currency over a sheet's counts.
    expect(checkBlend(ratio(["spend@meta-ads"], [`custom.calls@${SHEET}`]), brand)).toBeNull();
    expect(checkBlend(sum("clicks@google-ads", `custom.calls@${SHEET}`), brand)).toBeNull();
  });

  it("refuses rates, unknown metrics and sources a metric doesn't have", () => {
    expect(checkBlend(sum("roas@meta-ads", "roas@google-ads"), brand)).toMatch(
      /roas@meta-ads is a rate.*revenue and spend/,
    );
    expect(checkBlend(sum("nothing@meta-ads"), brand)).toMatch(/unknown metric nothing/);
    expect(checkBlend(sum("spend@shopify"), brand)).toMatch(/has no source shopify/);
    expect(checkBlend(sum("thruplays@google-ads", "thruplays@meta-ads"), brand)).toMatch(
      /thruplays has no source google-ads/,
    );
    expect(checkBlend(sum("custom.calls@sheets"), brand)).toMatch(/connection's id/);
  });

  it("refuses a sum whose parts don't share a unit", () => {
    expect(checkBlend(sum("spend@meta-ads", "clicks@google-ads"), brand)).toMatch(
      /A sum's parts need one unit: spend@meta-ads is currency, clicks@google-ads is count/,
    );
    expect(
      checkBlend(ratio(["spend@meta-ads"], ["clicks@meta-ads", "spend@google-ads"]), brand),
    ).toMatch(/The denominator's parts need one unit/);
    // Custom data has no currency, so it only adds to counts.
    expect(checkBlend(sum("spend@meta-ads", `custom.revenue@${SHEET}`), brand)).toMatch(
      /custom.revenue@.* has no currency, so it only adds to counts/,
    );
  });

  it("keeps a brand's sheets out of a workspace template", () => {
    expect(checkBlend(sum("clicks@meta-ads", `custom.calls@${SHEET}`), template)).toMatch(
      /reads one brand's sheet or file, so a workspace template can't have it/,
    );
    expect(checkBlend(sum("spend@meta-ads", "spend@google-ads"), template)).toBeNull();
  });
});

describe("blendOverlap", () => {
  it("names the platforms when one sum adds their own claims", () => {
    expect(blendOverlap(sum("ad_conversions@google-ads", "ad_conversions@meta-ads"))).toEqual([
      "google-ads",
      "meta-ads",
    ]);
    expect(
      blendOverlap(ratio(["revenue@meta-ads", "revenue@tiktok-ads"], ["spend@meta-ads"])),
    ).toEqual(["meta-ads", "tiktok-ads"]);
  });

  it("finds none in one platform's claims, the store's sales, or across a ratio's sides", () => {
    expect(blendOverlap(sum("ad_conversions@meta-ads"))).toEqual([]);
    expect(
      blendOverlap(ratio(["revenue@shopify"], ["spend@meta-ads", "spend@google-ads"])),
    ).toEqual([]);
    expect(blendOverlap(ratio(["revenue@meta-ads"], ["ad_conversions@google-ads"]))).toEqual([]);
    // LinkedIn's lead forms are its own: no other platform sees them.
    expect(blendOverlap(sum("ad_leads@meta-ads", "ad_leads@linkedin-ads"))).toEqual([]);
  });
});
