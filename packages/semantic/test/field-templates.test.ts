// Custom dimension templates (ADR 0014; ADR 0045, amended at build): each is a field a person could
// write by hand, and its starting rules sort the demo brand's campaigns sensibly.
import { FIELD_TEMPLATES, FieldDefinition, FieldKey, referenceProblem } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { fieldValues, type Campaign } from "../src/fields.ts";

/** The demo brand's campaigns (packages/demo), as the field evaluator reads them. */
const DEMO: Campaign[] = [
  ["google-ads", "SEARCH", "Search | Brand"],
  ["google-ads", "SEARCH", "Search | Coffee beans"],
  ["google-ads", "PERFORMANCE_MAX", "Performance Max | All products"],
  ["meta-ads", "OUTCOME_SALES", "Prospecting | Subscriptions"],
  ["meta-ads", "OUTCOME_SALES", "Retargeting | Cart viewers"],
].map(([platform, type, name]) => ({
  platform: platform ?? null,
  campaign_type: type ?? null,
  campaign_name: name ?? null,
  account_name: "Fernhill",
}));

describe("FIELD_TEMPLATES", () => {
  it("each saves as a field a person could make: its key, its definition, no references", () => {
    const keys = FIELD_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of FIELD_TEMPLATES) {
      expect(FieldKey.safeParse(t.key).success, t.key).toBe(true);
      const { label, rules, fallback } = t;
      expect(FieldDefinition.parse({ label, rules, fallback })).toEqual({ label, rules, fallback });
      expect(referenceProblem(new Map([[t.key, t]]))).toBeNull();
    }
  });

  it("sorts the demo brand's campaigns by channel, funnel stage and campaign type", () => {
    const fields = new Map(FIELD_TEMPLATES.map((t) => [t.key, t]));
    const sorted = DEMO.map((c) => {
      const value = fieldValues(fields, c);
      return [c.campaign_name, value("channel"), value("funnel_stage"), value("campaign_kind")];
    });
    expect(sorted).toEqual([
      ["Search | Brand", "Paid search", "Brand", "Search"],
      ["Search | Coffee beans", "Paid search", "Other", "Search"],
      ["Performance Max | All products", "Shopping", "Other", "Performance Max"],
      ["Prospecting | Subscriptions", "Paid social", "Prospecting", "Sales"],
      ["Retargeting | Cart viewers", "Paid social", "Retargeting", "Sales"],
    ]);
  });

  it("sorts ad sets and ads by creative type and funnel stage, by their names, else the ad's format (ADR 0053)", () => {
    const fields = new Map(FIELD_TEMPLATES.map((t) => [t.key, t]));
    const ad = (adGroup: string, adName: string, adType: string | null) =>
      fieldValues(
        fields,
        {
          platform: "meta-ads",
          campaign_type: "OUTCOME_SALES",
          campaign_name: "Spring",
          account_name: null,
        },
        { "ad.ad_group": adGroup, "ad.ad": adName, "ad.ad_type": adType },
      );
    expect(
      [
        ad("Prospecting · UGC testimonials", "Barista review", "video"),
        ad("Retargeting · cart viewers", "Spring reel", "video"),
        ad("LAL 1% · static", "Bag shot", "image"),
        ad("Broad", "Price card", "carousel"),
        ad("Interests", "Hello", null),
      ].map((v) => [v("creative_type"), v("ad_set_funnel_stage")]),
    ).toEqual([
      ["UGC", "Prospecting"],
      ["Video", "Retargeting"],
      ["Static", "Prospecting"],
      ["Static", "Prospecting"],
      ["Other", "Prospecting"],
    ]);
  });

  it("names a campaign type it doesn't know as the platform does", () => {
    const fields = new Map(FIELD_TEMPLATES.map((t) => [t.key, t]));
    const campaign = {
      platform: "tiktok-ads",
      campaign_type: "RF_REACH",
      campaign_name: "Spring",
      account_name: null,
    };
    expect(fieldValues(fields, campaign)("campaign_kind")).toBe("RF_REACH");
    expect(fieldValues(fields, campaign)("channel")).toBe("Paid social");
  });
});
