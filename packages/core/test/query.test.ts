import { describe, expect, it } from "vitest";
import { QueryRequest } from "../src/query.ts";

const base = {
  brand_id: "00000000-0000-4000-8000-000000000001",
  metrics: ["spend"],
  from: "2026-11-01",
  to: "2026-11-30",
  granularity: "total",
};
const ok = (extra: object) => QueryRequest.safeParse({ ...base, ...extra }).success;

describe("QueryRequest breakdowns and filters", () => {
  it("groups by a built-in breakdown or a custom dimension", () => {
    expect(ok({ group_by: "platform" })).toBe(true);
    expect(ok({ group_by: "campaign_name" })).toBe(true);
    expect(ok({ group_by: "channel" })).toBe(true);
    // Other campaign fields are neither built in nor a custom dimension's key.
    expect(ok({ group_by: "campaign_type" })).toBe(false);
    expect(ok({ group_by: "Channel" })).toBe(false);
  });

  it("takes one filter, as before, or a list on different dimensions", () => {
    const channel = { dimension: "channel", values: ["Paid search", null] };
    const platform = { dimension: "platform", values: ["meta-ads"] };
    expect(ok({ filter: channel })).toBe(true);
    expect(ok({ filter: [channel, platform] })).toBe(true);
    expect(ok({ filter: [] })).toBe(false);
    expect(ok({ filter: [channel, channel] })).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({ dimension: `d${i}`, values: ["x"] }));
    expect(ok({ filter: six })).toBe(false);
  });
});

describe("QueryRequest metric keys", () => {
  it("takes a bare key, or one naming its source after @ (ADR 0042)", () => {
    for (const key of [
      "spend",
      "custom.offline_leads",
      "spend@meta-ads",
      "roas@google-ads",
      "revenue@shopify",
      "custom.offline_leads@00000000-0000-4000-8000-0000000000aa",
      "metric.total_ad_spend",
      "metric.purchases@ga4",
    ]) {
      expect(ok({ metrics: [key] }), key).toBe(true);
    }
    for (const key of [
      "spend@",
      "@meta-ads",
      "spend@Meta-Ads",
      "spend@meta-ads-",
      "spend@meta_ads",
      "spend@meta-ads@google-ads",
      "spend@meta ads",
      "blend.total_ad_spend",
      "blend.",
      "blend.Total",
      "blend.total@meta-ads",
      "blend.total.spend",
    ]) {
      expect(ok({ metrics: [key] }), key).toBe(false);
    }
  });
});
