/**
 * Custom dimension templates (ADR 0014; ADR 0045, amended at build): starting rules for the fields
 * agencies make most, a list a person opens on the Fields page and picks from. Picking one opens
 * the field editor with its rules filled in, to change before saving; saved, it's the brand's own
 * field, with nothing linking it back to the template. Backcast never adds one on its own.
 *
 * Rules read only what every ad platform's campaigns carry: the platform (its provider id), the
 * campaign type (Google's channel type, the other platforms' objective) and the campaign's name.
 * Equality ignores case. No database or Node code, so the browser reads them.
 */
import type { FieldDefinition, FieldOutput, FieldRule, FieldTest } from "./fields.ts";

export interface FieldTemplate extends FieldDefinition {
  /** Also the key it's saved by, unless the person changes it. */
  key: string;
  /** What it groups by, in words. */
  description: string;
}

const value = (v: string): FieldOutput => ({ value: v });
const platformIs = (...values: string[]): FieldTest => ({
  field: "platform",
  op: "is_one_of",
  values,
});
const typeIs = (...values: string[]): FieldTest => ({
  field: "campaign_type",
  op: "is_one_of",
  values,
});
/** The campaign's name contains any of these. */
const nameHas = (...words: string[]): FieldTest => ({
  op: "any",
  when: words.map((w) => ({ field: "campaign_name", op: "contains", value: w })),
});
const rule = (then: string, ...when: FieldTest[]): FieldRule => ({
  match: "all",
  when,
  then: value(then),
});

/** Every field template, in the order the Fields page lists them. */
export const FIELD_TEMPLATES: readonly FieldTemplate[] = [
  {
    key: "channel",
    label: "Channel",
    description:
      "Paid search, shopping, video and display, paid social, programmatic and retail media",
    rules: [
      rule(
        "Paid search",
        platformIs("google-ads", "microsoft-ads"),
        typeIs("SEARCH", "SEARCH_AND_CONTENT"),
      ),
      rule(
        "Shopping",
        platformIs("google-ads", "microsoft-ads"),
        typeIs("SHOPPING", "PERFORMANCE_MAX"),
      ),
      rule(
        "Video and display",
        platformIs("google-ads", "microsoft-ads"),
        typeIs("VIDEO", "DISPLAY", "DEMAND_GEN", "DISCOVERY", "AUDIENCE"),
      ),
      rule(
        "Paid social",
        platformIs(
          "meta-ads",
          "tiktok-ads",
          "linkedin-ads",
          "pinterest-ads",
          "snapchat-ads",
          "reddit-ads",
        ),
      ),
      rule("Programmatic", platformIs("choozle", "criteo", "adroll", "mntn")),
      rule("Retail media", platformIs("amazon-ads")),
    ],
    fallback: value("Other"),
  },
  {
    key: "funnel_stage",
    label: "Funnel stage",
    description: "Brand, retargeting or prospecting, by words in the campaign's name",
    rules: [
      rule("Brand", nameHas("brand")),
      rule("Retargeting", nameHas("retarget", "remarketing", "rmkt", "cart", "visitors")),
      rule("Prospecting", nameHas("prospect", "lookalike", "broad", "acquisition", "cold")),
    ],
    fallback: value("Other"),
  },
  {
    key: "campaign_kind",
    label: "Campaign type",
    description: "Each platform's campaign type or objective, in words that match across platforms",
    rules: [
      rule("Search", typeIs("SEARCH")),
      rule("Shopping", typeIs("SHOPPING")),
      rule("Performance Max", typeIs("PERFORMANCE_MAX")),
      rule("Video", typeIs("VIDEO", "VIDEO_VIEWS")),
      rule("Display", typeIs("DISPLAY", "DEMAND_GEN", "DISCOVERY")),
      rule(
        "Sales",
        typeIs(
          "OUTCOME_SALES",
          "CONVERSIONS",
          "WEBSITE_CONVERSIONS",
          "PRODUCT_SALES",
          "APP_PROMOTION",
        ),
      ),
      rule("Leads", typeIs("OUTCOME_LEADS", "LEAD_GENERATION")),
      rule("Traffic", typeIs("OUTCOME_TRAFFIC", "TRAFFIC", "WEBSITE_VISIT")),
      rule("Awareness", typeIs("OUTCOME_AWARENESS", "REACH", "BRAND_AWARENESS")),
      rule("Engagement", typeIs("OUTCOME_ENGAGEMENT", "ENGAGEMENT")),
    ],
    // Any other type as the platform names it.
    fallback: { field: "campaign_type" },
  },
];
