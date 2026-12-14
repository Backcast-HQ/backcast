import { describe, expect, it } from "vitest";
import {
  Blend,
  BlendChangeDetail,
  BlendDefinition,
  BlendInput,
  BlendKey,
  BlendOffer,
  blendParts,
  blendSources,
  diffBlend,
  MAX_BLEND_PARTS,
  type BlendEdit,
} from "../src/blends.ts";

const totalSpend: BlendEdit = {
  label: "Total ad spend",
  direction: "neutral",
  definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
};
const mer: BlendEdit = {
  label: "Whole-store ROAS",
  direction: "up",
  definition: {
    kind: "ratio",
    numerator: ["revenue@shopify"],
    denominator: ["spend@google-ads", "spend@meta-ads"],
    multiplier: 1,
  },
};

describe("blend schemas", () => {
  it("takes sums and ratios of sourced parts", () => {
    expect(BlendDefinition.parse(totalSpend.definition)).toEqual(totalSpend.definition);
    expect(BlendDefinition.parse(mer.definition)).toEqual(mer.definition);
    const sheet = "custom.offline_leads@6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5f";
    expect(
      BlendDefinition.safeParse({ kind: "sum", parts: [sheet, "ad_leads@meta-ads"] }).success,
    ).toBe(true);
  });

  it("refuses bare keys, blend keys, repeats, no parts, too many parts and a bad multiplier", () => {
    const bad: unknown[] = [
      { kind: "sum", parts: ["spend"] },
      { kind: "sum", parts: ["blend.total@meta-ads"] },
      { kind: "sum", parts: ["spend@meta-ads", "spend@meta-ads"] },
      { kind: "sum", parts: [] },
      {
        kind: "sum",
        parts: Array.from({ length: MAX_BLEND_PARTS + 1 }, (_, i) => `m${i}@meta-ads`),
      },
      { ...mer.definition, multiplier: 0 },
      { ...mer.definition, multiplier: -100 },
      { kind: "ratio", numerator: ["revenue@shopify"], denominator: [], multiplier: 1 },
      { kind: "sum", parts: ["spend@meta-ads"], multiplier: 1 },
      { kind: "average", parts: ["spend@meta-ads"] },
    ];
    for (const d of bad)
      expect(BlendDefinition.safeParse(d).success, JSON.stringify(d)).toBe(false);
  });

  it("keys a blend like a custom field", () => {
    expect(BlendKey.safeParse("total_ad_spend").success).toBe(true);
    for (const k of ["Total", "1st", "blend.total", "", "a".repeat(64)]) {
      expect(BlendKey.safeParse(k).success, k).toBe(false);
    }
    expect(BlendInput.safeParse({ key: "mer", ...mer }).success).toBe(true);
    expect(BlendInput.safeParse({ key: "mer", ...mer, label: "  " }).success).toBe(false);
    expect(BlendInput.safeParse({ key: "mer", ...mer, direction: "sideways" }).success).toBe(false);
  });

  it("describes a blend, its change log and an offer", () => {
    const at = "2026-12-14T10:00:00.000Z";
    const id = "6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5f";
    expect(
      Blend.safeParse({
        id,
        brand_id: id,
        key: "total_ad_spend",
        ...totalSpend,
        template_key: "total-ad-spend",
        archived_at: null,
        created_by: id,
        created_at: at,
        updated_by: null,
        updated_at: at,
      }).success,
    ).toBe(true);
    expect(
      BlendOffer.safeParse({
        id,
        brand_id: id,
        template_key: null,
        origin: "migration",
        blend: { key: "mer", ...mer },
        status: "declined",
        offered_at: at,
        decided_by: id,
        decided_at: at,
        blend_id: null,
      }).success,
    ).toBe(true);
    expect(BlendChangeDetail.safeParse({ action: "created", blend: mer }).success).toBe(true);
    expect(BlendChangeDetail.safeParse({ action: "archived" }).success).toBe(true);
    expect(BlendChangeDetail.safeParse({ action: "edited", changes: { size: 1 } }).success).toBe(
      false,
    );
  });
});

describe("blend helpers", () => {
  it("lists parts by side and sources once each", () => {
    expect(blendParts(mer.definition)).toEqual([
      { side: "numerator", key: "revenue@shopify" },
      { side: "denominator", key: "spend@google-ads" },
      { side: "denominator", key: "spend@meta-ads" },
    ]);
    expect(blendSources(mer.definition)).toEqual(["google-ads", "meta-ads", "shopify"]);
    expect(blendSources({ kind: "sum", parts: ["clicks@meta-ads", "spend@meta-ads"] })).toEqual([
      "meta-ads",
    ]);
  });

  it("logs only what an edit changed", () => {
    expect(diffBlend(mer, mer)).toBeNull();
    expect(
      diffBlend(mer, {
        ...mer,
        label: "MER",
        definition: {
          kind: "ratio",
          numerator: ["revenue@shopify"],
          denominator: ["spend@meta-ads", "spend@tiktok-ads"],
          multiplier: 1,
        },
      }),
    ).toEqual({
      label: { from: "Whole-store ROAS", to: "MER" },
      added: [{ side: "denominator", key: "spend@tiktok-ads" }],
      removed: [{ side: "denominator", key: "spend@google-ads" }],
    });
  });

  it("logs a change of kind, direction and multiplier, with parts moving sides", () => {
    const spendShare: BlendEdit = {
      label: "Total ad spend",
      direction: "down",
      definition: {
        kind: "ratio",
        numerator: ["spend@google-ads"],
        denominator: ["spend@google-ads", "spend@meta-ads"],
        multiplier: 100,
      },
    };
    expect(diffBlend(totalSpend, spendShare)).toEqual({
      direction: { from: "neutral", to: "down" },
      kind: { from: "sum", to: "ratio" },
      multiplier: { from: null, to: 100 },
      added: [
        { side: "numerator", key: "spend@google-ads" },
        { side: "denominator", key: "spend@google-ads" },
        { side: "denominator", key: "spend@meta-ads" },
      ],
      removed: [
        { side: "parts", key: "spend@google-ads" },
        { side: "parts", key: "spend@meta-ads" },
      ],
    });
  });
});
