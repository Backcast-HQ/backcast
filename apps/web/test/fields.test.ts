import { describe, expect, it } from "vitest";
import {
  cleanDraft,
  dimensionRows,
  conditionFor,
  copiedText,
  draftProblems,
  keyFromLabel,
  outputText,
  preview,
  readsBeyondCampaigns,
  type PreviewCampaign,
} from "../lib/fields.ts";

describe("fields reading any dimension (ADR 0043)", () => {
  it("knows what waits for lookup tables: a dimension read, or a whole value", () => {
    const part = { field: "campaign_name", delimiter: "_", part: 2 };
    expect(readsBeyondCampaigns({ rules: [], fallback: part })).toBe(false);
    expect(readsBeyondCampaigns({ rules: [], fallback: { field: "campaign_name" } })).toBe(true);
    expect(
      readsBeyondCampaigns({
        rules: [{ when: [{ field: "web.page", op: "is_set" }], then: { value: "x" } }],
        fallback: null,
      }),
    ).toBe(true);
  });

  it("says a whole value in words", () => {
    expect(outputText({ field: "campaign_name" }, new Map())).toBe("Campaign name as it is");
  });

  it("previews a field over a dimension from one source's ranked values", () => {
    const rows = dimensionRows("web.page", {
      platform: "ga4",
      source: "Google Analytics",
      measure: { label: "Page views", unit: "count" },
      rows: [
        { value: "/blog/a", total: "30" },
        { value: "/contact", total: "10" },
        { value: null, total: "5" },
      ],
    });
    const result = preview(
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
      new Map(),
      rows,
    );
    expect(result.buckets.map((b) => [b.value, b.spend, b.examples])).toEqual([
      ["Blog", 30, ["/blog/a"]],
      ["/contact", 10, ["/contact"]],
      [null, 5, []],
    ]);
    expect(result.totalSpend).toBe(45);
  });
});

const campaign = (name: string, spend: string | null, clicks = "1"): PreviewCampaign => ({
  campaign: { campaign_name: name, campaign_type: null, platform: "google-ads", account_name: "A" },
  spend,
  clicks,
});

describe("the Fields page's helpers", () => {
  it("makes a key from a label", () => {
    expect(keyFromLabel("Funnel stage")).toBe("funnel_stage");
    expect(keyFromLabel("  Café / Région 2 ")).toBe("cafe_region_2");
    expect(keyFromLabel("2026 plan")).toBe("plan");
    expect(keyFromLabel("Platform")).toBe("platform_field");
  });

  it("keeps what it can when the operator changes", () => {
    const is = { field: "campaign_name", op: "is" as const, value: "Brand" };
    expect(conditionFor("campaign_name", "is_one_of", is)).toEqual({
      field: "campaign_name",
      op: "is_one_of",
      values: ["Brand"],
    });
    expect(conditionFor("campaign_name", "contains", is)).toMatchObject({ value: "Brand" });
    expect(conditionFor("campaign_name", "is_set", is)).toEqual({
      field: "campaign_name",
      op: "is_set",
    });
  });

  it("drops blank lines from a list before checking", () => {
    const draft = cleanDraft({
      label: "x",
      rules: [
        {
          when: [{ field: "campaign_name", op: "is_one_of", values: ["a ", "", " b"] }],
          then: { value: "y" },
        },
      ],
      fallback: null,
    });
    expect(draft.rules[0]?.when[0]).toMatchObject({ values: ["a", "b"] });
  });

  it("finds problems by path, a pattern's in its own words", () => {
    const problems = draftProblems(
      "Bad Key",
      {
        label: "",
        rules: [
          {
            when: [{ field: "campaign_name", op: "matches", pattern: "(br" }],
            then: { value: "" },
          },
        ],
        fallback: null,
      },
      new Map(),
    );
    expect([...problems.keys()].sort()).toEqual([
      "key",
      "label",
      "rules.0.then.value",
      "rules.0.when.0.pattern",
    ]);
    expect(problems.get("rules.0.when.0.pattern")).toMatch(/missing closing \)/);
  });

  it("finds problems inside a group by their path, and cleans a group's lists", () => {
    const draft = cleanDraft({
      label: "Channel",
      rules: [
        {
          match: "any" as const,
          when: [
            {
              op: "any" as const,
              when: [
                { field: "campaign_name", op: "matches" as const, pattern: "(br" },
                { field: "campaign_name", op: "is_one_of" as const, values: [" a ", ""] },
              ],
            },
            { op: "all" as const, when: [] },
          ],
          then: { value: "x" },
        },
      ],
      fallback: null,
    });
    const group = draft.rules[0]?.when[0];
    expect(group && "when" in group ? group.when[1] : null).toEqual({
      field: "campaign_name",
      op: "is_one_of",
      values: ["a"],
    });
    const problems = draftProblems("channel", draft, new Map());
    expect([...problems.keys()].sort()).toEqual([
      "rules.0.when.0.when.0.pattern",
      "rules.0.when.1.when",
    ]);
    expect(problems.get("rules.0.when.0.when.0.pattern")).toMatch(/missing closing \)/);
    expect(preview("channel", draft, new Map(), [campaign("BR", "1")]).error).toMatch(/pattern/);
    const emptyGroup = {
      rules: [{ when: [{ op: "all" as const, when: [] }], then: { value: "x" } }],
      fallback: null,
    };
    expect(preview("channel", emptyGroup, new Map(), [campaign("BR", "1")]).error).toMatch(
      /group above needs a condition/,
    );
  });

  it("puts a part that isn't a whole number on the part number, where it was typed", () => {
    const problems = draftProblems(
      "channel",
      {
        label: "Channel",
        rules: [],
        fallback: { field: "campaign_name", delimiter: "_", part: 1.5 },
      },
      new Map(),
    );
    expect([...problems]).toEqual([["fallback.part", "a whole number from 1 to 64"]]);
  });

  it("flags a field that reads a missing one", () => {
    const problems = draftProblems(
      "channel",
      {
        label: "Channel",
        rules: [{ when: [{ field: "media", op: "is_set" }], then: { value: "x" } }],
        fallback: null,
      },
      new Map(),
    );
    expect(problems.get("references")).toBe("channel reads media, which doesn't exist");
  });

  it("previews spend and clicks per value, biggest first, unset last with examples", () => {
    const result = preview(
      "channel",
      {
        rules: [
          {
            when: [{ field: "campaign_name", op: "contains", value: "search" }],
            then: { value: "Search" },
          },
        ],
        fallback: null,
      },
      new Map(),
      [
        campaign("BR_Search_1", "10", "4"),
        campaign("BR_Search_2", "5.5", "2"),
        campaign("Retargeting", "100"),
        campaign("Euro", null),
      ],
    );
    expect(result.totalSpend).toBe(115.5);
    expect(result.unconverted).toBe(1);
    expect(result.buckets).toEqual([
      {
        value: "Search",
        campaigns: 2,
        spend: 15.5,
        clicks: 6,
        examples: ["BR_Search_1", "BR_Search_2"],
      },
      { value: null, campaigns: 2, spend: 100, clicks: 2, examples: ["Retargeting", "Euro"] },
    ]);
  });

  it("says when rules can't run", () => {
    const loop = new Map([
      [
        "a",
        {
          rules: [{ when: [{ field: "a", op: "is_set" as const }], then: { value: "x" } }],
          fallback: null,
        },
      ],
    ]);
    expect(
      preview("b", { rules: [], fallback: { field: "a", delimiter: "_", part: 1 } }, loop, [
        campaign("x", "1"),
      ]).error,
    ).toMatch(/reads itself/);
  });
});

describe("copiedText", () => {
  it("says what a copy did", () => {
    expect(copiedText({ copied: 2, skipped: 0 })).toBe("Copied 2 fields.");
    expect(copiedText({ copied: 0, skipped: 1 })).toBe(
      "Copied 0 fields. Kept 1 field this brand already had.",
    );
    expect(copiedText({ copied: 0, skipped: 0 })).toBe("That brand has no fields of its own.");
  });
});
