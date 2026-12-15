import type { FieldCondition } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { carriedTogether, fieldSplitProblem } from "../src/field-reads.ts";
import {
  dimensionValue,
  fieldNeeds,
  fieldValues,
  type Campaign,
  type FieldRules,
  type FieldSet,
} from "../src/fields.ts";

const campaign = (name: string | null, more: Partial<Campaign> = {}): Campaign => ({
  campaign_name: name,
  campaign_type: null,
  platform: "google-ads",
  account_name: "Main account",
  ...more,
});

/** Whether one condition matches, as the only rule of a field. */
const matches = (when: FieldCondition, c: Campaign) =>
  fieldValues(
    new Map([["f", { rules: [{ when: [when], then: { value: "yes" } }], fallback: null }]]),
    c,
  )("f") === "yes";

describe("fieldValues", () => {
  const name = "BR_Search_Brand_US";

  it("tests each operator, ignoring case", () => {
    const f = "campaign_name";
    const cases: [FieldCondition, boolean][] = [
      [{ field: f, op: "is", value: "br_search_brand_us" }, true],
      [{ field: f, op: "is", value: "BR_Search" }, false],
      [{ field: f, op: "is_not", value: "x" }, true],
      [{ field: f, op: "is_one_of", values: ["a", "BR_SEARCH_BRAND_US"] }, true],
      [{ field: f, op: "is_none_of", values: ["a", "b"] }, true],
      [{ field: f, op: "contains", value: "search" }, true],
      [{ field: f, op: "starts_with", value: "br_" }, true],
      [{ field: f, op: "ends_with", value: "_us" }, true],
      [{ field: f, op: "ends_with", value: "_uk" }, false],
      [{ field: f, op: "is_empty" }, false],
      [{ field: f, op: "is_set" }, true],
      [{ field: f, op: "has_parts", delimiter: "_", parts: 4 }, true],
      [{ field: f, op: "has_parts", delimiter: "_", parts: 5 }, false],
      [{ field: f, op: "matches", pattern: "^br_(search|pmax)_" }, true],
      [{ field: f, op: "matches", pattern: "^pmax" }, false],
    ];
    for (const [when, expected] of cases) {
      expect(matches(when, campaign(name)), JSON.stringify(when)).toBe(expected);
    }
  });

  it("treats a missing or blank field as empty: only is not, none of and is empty match it", () => {
    for (const c of [campaign(null), campaign("  ")]) {
      expect(matches({ field: "campaign_name", op: "is_empty" }, c)).toBe(true);
      expect(matches({ field: "campaign_name", op: "is_not", value: "x" }, c)).toBe(true);
      expect(matches({ field: "campaign_name", op: "is_none_of", values: ["x"] }, c)).toBe(true);
      expect(matches({ field: "campaign_name", op: "contains", value: "x" }, c)).toBe(false);
      expect(matches({ field: "campaign_name", op: "matches", pattern: ".*" }, c)).toBe(false);
    }
  });

  it("takes the first matching rule, then the fallback, else null", () => {
    const channel: FieldRules = {
      rules: [
        { when: [{ field: "platform", op: "is", value: "meta-ads" }], then: { value: "Social" } },
        {
          when: [{ field: "campaign_name", op: "contains", value: "search" }],
          then: { value: "Search" },
        },
        {
          when: [{ field: "campaign_name", op: "contains", value: "brand" }],
          then: { value: "Brand" },
        },
      ],
      fallback: { value: "Other" },
    };
    const fields: FieldSet = new Map([["channel", channel]]);
    expect(fieldValues(fields, campaign(name))("channel")).toBe("Search");
    expect(fieldValues(fields, campaign(name, { platform: "meta-ads" }))("channel")).toBe("Social");
    expect(fieldValues(fields, campaign("Retargeting"))("channel")).toBe("Other");
    const noFallback: FieldSet = new Map([["channel", { ...channel, fallback: null }]]);
    expect(fieldValues(noFallback, campaign("Retargeting"))("channel")).toBeNull();
  });

  it("splits out a part, trimmed, and moves on when the part is missing", () => {
    const market: FieldSet = new Map([
      [
        "market",
        {
          rules: [{ when: [], then: { field: "campaign_name", delimiter: "_", part: 4 } }],
          fallback: { value: "Global" },
        },
      ],
    ]);
    expect(fieldValues(market, campaign("BR_Search_Brand_ US "))("market")).toBe("US");
    expect(fieldValues(market, campaign("BR_Search_Brand"))("market")).toBe("Global");
    expect(fieldValues(market, campaign("BR_Search_Brand_"))("market")).toBe("Global");
  });

  it("reads other fields, and refuses a field that reads itself", () => {
    const fields: FieldSet = new Map<string, FieldRules>([
      [
        "media",
        {
          rules: [{ when: [], then: { field: "campaign_name", delimiter: "_", part: 2 } }],
          fallback: null,
        },
      ],
      [
        "paid",
        {
          rules: [
            {
              when: [{ field: "media", op: "is_one_of", values: ["search", "pmax"] }],
              then: { value: "Paid" },
            },
          ],
          fallback: { field: "media", delimiter: "|", part: 1 },
        },
      ],
    ]);
    expect(fieldValues(fields, campaign(name))("paid")).toBe("Paid");
    expect(fieldValues(fields, campaign("BR_Email_X"))("paid")).toBe("Email");
    const loop: FieldSet = new Map([
      [
        "a",
        { rules: [{ when: [{ field: "a", op: "is_set" }], then: { value: "x" } }], fallback: null },
      ],
    ]);
    expect(() => fieldValues(loop, campaign(name))("a")).toThrow(/reads itself/);
  });

  it("combines a rule's conditions with all or any, and a group its own way", () => {
    const has = (value: string): FieldCondition => ({
      field: "campaign_name",
      op: "contains",
      value,
    });
    const google: FieldCondition = { field: "platform", op: "is", value: "google-ads" };
    const one = (rule: FieldRules["rules"][number]) => (c: Campaign) =>
      fieldValues(new Map([["f", { rules: [rule], fallback: null }]]), c)("f");
    const yes = { value: "yes" };

    // Saved before "any" existed: no match means all.
    const all = one({ when: [has("brand"), has("search")], then: yes });
    expect(all(campaign(name))).toBe("yes");
    expect(all(campaign("BR_Search_Generic"))).toBeNull();

    const any = one({ match: "any", when: [has("brand"), has("pmax")], then: yes });
    expect(any(campaign(name))).toBe("yes");
    expect(any(campaign("PMax_All"))).toBe("yes");
    expect(any(campaign("Display_Retargeting"))).toBeNull();

    // Google Ads, and (brand or pmax).
    const grouped = one({
      when: [google, { op: "any", when: [has("brand"), has("pmax")] }],
      then: yes,
    });
    expect(grouped(campaign(name))).toBe("yes");
    expect(grouped(campaign("PMax_All"))).toBe("yes");
    expect(grouped(campaign("PMax_All", { platform: "meta-ads" }))).toBeNull();
    expect(grouped(campaign("Display_Retargeting"))).toBeNull();

    // Meta Ads, or (brand and search).
    const either = one({
      match: "any",
      when: [
        { field: "platform", op: "is", value: "meta-ads" },
        { op: "all", when: [has("brand"), has("search")] },
      ],
      then: yes,
    });
    expect(either(campaign("Prospecting", { platform: "meta-ads" }))).toBe("yes");
    expect(either(campaign(name))).toBe("yes");
    expect(either(campaign("BR_Search_Generic"))).toBeNull();

    // No conditions holds for every campaign, whichever way it combines.
    expect(one({ match: "any", when: [], then: yes })(campaign(null))).toBe("yes");
  });

  it("tries the next rule when an any rule's part is missing, like any other", () => {
    const fields: FieldSet = new Map([
      [
        "market",
        {
          rules: [
            {
              match: "any",
              when: [{ field: "platform", op: "is", value: "google-ads" }],
              then: { field: "campaign_name", delimiter: "_", part: 9 },
            },
          ],
          fallback: { value: "Global" },
        },
      ],
    ]);
    expect(fieldValues(fields, campaign(name))("market")).toBe("Global");
  });
});

describe("fields over a row's dimensions (ADR 0043)", () => {
  const kind: FieldSet = new Map([
    [
      "kind",
      {
        rules: [
          {
            when: [{ field: "web.page", op: "starts_with", value: "/blog/" }],
            then: { value: "Blog" },
          },
        ],
        fallback: { field: "web.page" },
      },
    ],
  ]);
  const value = (page: string | null) =>
    fieldValues(kind, campaign(null), { "web.page": page })("kind");

  it("reads the row's value, and keeps a raw value with a whole-value fallback", () => {
    expect(value("/BLOG/one")).toBe("Blog");
    expect(value("/about")).toBe("/about");
  });

  it("reads blank and GA4's (not set) as null, so they stay (not set)", () => {
    expect(value(null)).toBeNull();
    expect(value("  ")).toBeNull();
    expect(value("(not set)")).toBeNull();
    expect(dimensionValue(undefined)).toBeNull();
  });

  it("tries the next rule when a whole value is empty", () => {
    const fields: FieldSet = new Map([
      [
        "f",
        {
          rules: [{ when: [], then: { field: "web.page" } }],
          fallback: { value: "no page" },
        },
      ],
    ]);
    expect(fieldValues(fields, campaign(null), {})("f")).toBe("no page");
  });

  it("needs what a field reads: its columns, and a campaign only when it reads one", () => {
    const fields: FieldSet = new Map<string, FieldRules>([
      ...kind,
      ["channel", { rules: [], fallback: { field: "platform" } }],
      ["named", { rules: [], fallback: { field: "campaign_name" } }],
      [
        "mixed",
        {
          rules: [{ when: [{ field: "kind", op: "is", value: "Blog" }], then: { value: "x" } }],
          fallback: { field: "campaign_type" },
        },
      ],
      ["by_source", { rules: [], fallback: { field: "order.utm_source" } }],
    ]);
    expect(fieldNeeds(fields, "kind")).toEqual(["web.page"]);
    expect(fieldNeeds(fields, "channel")).toEqual(["campaign_name"]); // as before ADR 0043
    expect(fieldNeeds(fields, "named")).toEqual(["campaign_name"]);
    expect(fieldNeeds(fields, "mixed")).toEqual(["campaign_name", "web.page"]);
    expect(fieldNeeds(fields, "by_source")).toEqual(["order.utm_source"]);
  });

  it("refuses a field whose reads no source has together", () => {
    const fields: FieldSet = new Map<string, FieldRules>([
      ...kind,
      [
        "both",
        {
          rules: [{ when: [{ field: "kind", op: "is", value: "Blog" }], then: { value: "x" } }],
          fallback: { field: "order.utm_source" },
        },
      ],
      ["landing", { rules: [], fallback: { field: "web.landing_page" } }],
    ]);
    expect(fieldSplitProblem(fields, "kind")).toBeNull();
    expect(fieldSplitProblem(fields, "landing")).toBeNull();
    expect(fieldSplitProblem(fields, "both")).toBe(
      "both reads order.utm_source, web.page, which no source has together, so nothing could be split by it",
    );
    expect(carriedTogether(["campaign_name"])).toBe(true);
    expect(carriedTogether(["ad.ad_group"])).toBe(true);
    expect(carriedTogether(["campaign_name", "web.page"])).toBe(false);
  });
});
