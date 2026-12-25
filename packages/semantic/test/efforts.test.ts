// Which metrics an effort can be measured on (ADR 0011, 0042), and how a bare key reads across
// an effort's platforms, without a database.
import { emailCampaignDaily, emailFlowDaily } from "@backcast/db";
import { describe, expect, it } from "vitest";
import { effortObjectOf, resolveInput } from "../src/bindings.ts";
import { scopeBinding } from "../src/effort-scope.ts";
import { effortTotal, effortSources, QueryError } from "../src/index.ts";

const EMAIL = ["attentive", "hubspot", "klaviyo", "mailchimp", "omnisend"];

describe("effortSources", () => {
  it("offers what splits by campaign, send or flow", () => {
    expect(effortSources("spend")).toEqual([
      "adroll",
      "amazon-ads",
      "choozle",
      "criteo",
      "google-ads",
      "linkedin-ads",
      "meta-ads",
      "microsoft-ads",
      "mntn",
      "pinterest-ads",
      "reddit-ads",
      "snapchat-ads",
      "tiktok-ads",
    ]);
    expect(effortSources("delivered")).toEqual(EMAIL);
    expect(effortSources("open_rate")).toEqual(EMAIL);
    expect(effortSources("email_conversions")).toEqual([
      "attentive",
      "klaviyo",
      "mailchimp",
      "omnisend",
    ]);
    // A text's delivered is Attentive's sends: no delivery rate there, on an effort either.
    expect(effortSources("sms_click_rate")).toEqual(["attentive", "klaviyo", "omnisend"]);
    expect(effortSources("sms_delivery_rate")).toEqual(["klaviyo", "omnisend"]);
    expect(effortSources("ad_leads")).toEqual([
      "google-ads",
      "linkedin-ads",
      "meta-ads",
      "pinterest-ads",
    ]);
  });

  it("reads revenue and orders as the platforms' own claims, never the store's", () => {
    expect(effortSources("revenue")).not.toContain("shopify");
    expect(effortSources("revenue")).toContain("meta-ads");
    expect(effortSources("roas")).toContain("google-ads");
  });

  it("offers nothing store-wide or site-wide, nor reach", () => {
    for (const key of ["gross_sales", "customers", "sessions", "leads", "reach", "frequency"]) {
      expect(effortSources(key), key).toEqual([]);
    }
    expect(effortSources("cost_per_lead")).toEqual([]);
    expect(effortSources("no_such_metric")).toEqual([]);
  });
});

describe("effortTotal", () => {
  it("reads one platform as that source, a rate included", () => {
    expect(effortTotal("cost_per_video_view", ["meta-ads"])).toEqual({
      metric: "cost_per_video_view",
      parts: ["cost_per_video_view@meta-ads"],
      definition: { kind: "sum", parts: ["cost_per_video_view@meta-ads"] },
    });
  });

  it("adds several platforms' parts, and divides a rate's sums", () => {
    expect(effortTotal("clicks", ["google-ads", "klaviyo", "meta-ads"]).definition).toEqual({
      kind: "sum",
      parts: ["clicks@google-ads", "clicks@meta-ads"],
    });
    expect(effortTotal("roas", ["google-ads", "meta-ads"]).definition).toEqual({
      kind: "ratio",
      numerator: ["revenue@google-ads", "revenue@meta-ads"],
      denominator: ["spend@google-ads", "spend@meta-ads"],
      multiplier: 1,
    });
  });

  it("has no definition where none of the effort's platforms reads it", () => {
    expect(effortTotal("delivered", ["meta-ads"])).toEqual({
      metric: "delivered",
      parts: [],
      definition: null,
    });
  });

  it("refuses a paired rate across platforms", () => {
    expect(() => effortTotal("cost_per_video_view", ["google-ads", "meta-ads"])).toThrow(
      QueryError,
    );
  });
});

describe("scopeBinding", () => {
  it("cuts email inputs by campaign and flow, and leaves store inputs uncut", () => {
    const delivered = resolveInput("delivered", "whole_store", "net", {
      leadEvents: [],
      purchaseActions: [],
      leadActions: [],
    });
    if ("unbound" in delivered) throw new Error("delivered is bound");
    expect(delivered.bindings.map((b) => effortObjectOf(b)?.type)).toEqual([
      "email_campaign",
      "email_flow",
    ]);
    expect(delivered.bindings.map((b) => effortObjectOf(b)?.id)).toEqual([
      emailCampaignDaily.campaignId,
      emailFlowDaily.flowId,
    ]);
    const store = resolveInput("gross_sales", "whole_store", "net", {
      leadEvents: [],
      purchaseActions: [],
      leadActions: [],
    });
    if ("unbound" in store) throw new Error("gross_sales is bound");
    expect(store.bindings.map((b) => scopeBinding(b, { links: [] }))).toEqual([null]);
  });
});
