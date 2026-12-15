import { describe, expect, it } from "vitest";
import {
  builtInReads,
  conditionsOf,
  customReads,
  dimensionReads,
  FieldCondition,
  FieldDefinition,
  FieldOutput,
  FieldRule,
  FieldKey,
  fieldReads,
  patternProblem,
  patternTest,
  referenceProblem,
} from "../src/fields.ts";

const def = (rules: FieldDefinition["rules"], fallback: FieldDefinition["fallback"] = null) => ({
  rules,
  fallback,
});

describe("field schemas", () => {
  it("takes each operator with its own operands and nothing else", () => {
    const ok = [
      { field: "campaign_name", op: "is", value: "x" },
      { field: "campaign_name", op: "is_one_of", values: ["a", "b"] },
      { field: "campaign_name", op: "is_empty" },
      { field: "campaign_name", op: "has_parts", delimiter: "_", parts: 4 },
      { field: "campaign_name", op: "matches", pattern: "^br_" },
    ];
    for (const c of ok) expect(FieldCondition.safeParse(c).success, c.op).toBe(true);
    const bad = [
      { field: "campaign_name", op: "is", value: "" },
      { field: "campaign_name", op: "is", values: ["x"] },
      { field: "campaign_name", op: "is_one_of", values: [] },
      { field: "campaign_name", op: "has_parts", delimiter: "", parts: 4 },
      { field: "campaign_name", op: "has_parts", delimiter: "_", parts: 65 },
      { field: "campaign_name", op: "matches", pattern: "(" },
      { field: "Campaign", op: "is_set" },
      { field: "campaign_name", op: "sounds_like", value: "x" },
    ];
    for (const c of bad) expect(FieldCondition.safeParse(c).success, JSON.stringify(c)).toBe(false);
  });

  it("takes all or any on a rule and a group, groups one level deep and never empty", () => {
    const is = { field: "campaign_name", op: "is", value: "x" };
    const rule = (r: object) => FieldRule.safeParse({ then: { value: "y" }, ...r });
    expect(rule({ when: [is] }).success).toBe(true);
    expect(rule({ match: "any", when: [is, is] }).success).toBe(true);
    expect(rule({ when: [is, { op: "any", when: [is, is] }] }).success).toBe(true);
    expect(rule({ match: "either", when: [is] }).success).toBe(false);
    expect(rule({ when: [{ op: "any", when: [] }] }).success).toBe(false);
    expect(rule({ when: [{ op: "any", when: [{ op: "all", when: [is] }] }] }).success).toBe(false);
    expect(rule({ when: [{ op: "any", when: [is], match: "all" }] }).success).toBe(false);
    // A problem inside a group keeps its path, so the editor can put it under the control.
    const bad = rule({ when: [{ op: "any", when: [is, { ...is, value: "" }] }] });
    expect(bad.error?.issues[0]?.path).toEqual(["when", 0, "when", 1, "value"]);
    expect(conditionsOf({ when: [is, { op: "any", when: [is, is] }] } as FieldRule)).toHaveLength(
      3,
    );
  });

  it("explains a broken pattern in words, and limits its length", () => {
    expect(patternProblem("^br_(search|pmax)$")).toBeNull();
    expect(patternProblem("(")).toBe("missing closing ): `(`");
    expect(patternProblem("a".repeat(201))).toBe("at most 200 characters");
    expect(patternProblem("")).toBe("can't be empty");
    // RE2 has no back-references or look-arounds.
    expect(patternProblem("(.)\\1")).not.toBeNull();
    expect(patternProblem("(?=a)")).not.toBeNull();
  });

  it("matches ignoring case, in time linear in the text, whatever the pattern", () => {
    expect(patternTest("^SEARCH_")("search_brand")).toBe(true);
    expect(patternTest("[a-z]+(-[a-z]+)*$")("brand-search")).toBe(true);
    // Each of these takes a backtracking engine many seconds on a text this short.
    const started = Date.now();
    const slow = { "(a|a)*$": true, "^(a+)+$": false, "^(\\w|\\d)+$": false, "(.|\\s)*x": false };
    for (const [pattern, found] of Object.entries(slow)) {
      expect(patternProblem(pattern), pattern).toBeNull();
      expect(patternTest(pattern)("a".repeat(30) + "!"), pattern).toBe(found);
    }
    expect(patternTest("(a?){25}a{25}")("a".repeat(25))).toBe(true);
    // Large repeat counts, which inflate the compiled pattern, are refused; escaped braces aren't.
    expect(patternProblem("[^z]{1,999}z")).toBe("repeat counts go up to 100");
    expect(patternProblem("x{101,}")).toBe("repeat counts go up to 100");
    expect(patternProblem("a{2,100}\\{1000}")).toBeNull();
    // Counts that are each allowed but multiply into a large program are refused too.
    expect(patternProblem("((.?){10}){100}")).toMatch(/too complex/);
    expect(patternProblem("^br_(search|shopping)_.*$")).toBeNull();
    // A pattern reads at most the first 255 characters of a value.
    expect(patternTest("z$")("a".repeat(300) + "z")).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("keeps keys lowercase and away from campaign fields' names", () => {
    expect(FieldKey.safeParse("channel").success).toBe(true);
    expect(FieldKey.safeParse("Channel").success).toBe(false);
    expect(FieldKey.safeParse("1st").success).toBe(false);
    expect(FieldKey.safeParse("campaign_name").success).toBe(false);
  });

  it("trims a label and refuses an empty one", () => {
    expect(FieldDefinition.parse({ label: " Channel ", rules: [], fallback: null }).label).toBe(
      "Channel",
    );
    expect(FieldDefinition.safeParse({ label: "  ", rules: [], fallback: null }).success).toBe(
      false,
    );
  });
});

describe("references between fields", () => {
  const channel = def(
    [{ when: [{ field: "media", op: "is", value: "PS" }], then: { value: "Paid search" } }],
    { field: "campaign_name", delimiter: "_", part: 2 },
  );
  const media = def([{ when: [], then: { field: "campaign_name", delimiter: "_", part: 3 } }]);

  it("lists what a field reads, campaign fields included, once each", () => {
    expect(fieldReads(channel)).toEqual(["media", "campaign_name"]);
    expect(customReads(channel)).toEqual(["media"]);
  });

  it("reads the fields inside a group, and a cycle through one is still refused", () => {
    const grouped = def([
      {
        when: [
          { field: "platform", op: "is_set" },
          { op: "any", when: [{ field: "media", op: "is", value: "PS" }] },
        ],
        then: { value: "x" },
      },
    ]);
    expect(fieldReads(grouped)).toEqual(["platform", "media"]);
    const looped = def([
      { when: [{ op: "all", when: [{ field: "grouped", op: "is_set" }] }], then: { value: "x" } },
    ]);
    expect(
      referenceProblem(
        new Map([
          ["grouped", grouped],
          ["media", looped],
        ]),
      ),
    ).toMatch(/can't read itself/);
  });

  it("accepts a chain, and refuses a missing field and a cycle", () => {
    expect(
      referenceProblem(
        new Map([
          ["channel", channel],
          ["media", media],
        ]),
      ),
    ).toBeNull();
    expect(referenceProblem(new Map([["channel", channel]]))).toBe(
      "channel reads media, which doesn't exist",
    );
    const loop = def([{ when: [{ field: "channel", op: "is_set" }], then: { value: "x" } }]);
    expect(
      referenceProblem(
        new Map([
          ["channel", channel],
          ["media", loop],
        ]),
      ),
    ).toBe("channel reads media reads channel: a field can't read itself");
    const self = def([{ when: [{ field: "media", op: "is_set" }], then: { value: "x" } }]);
    expect(referenceProblem(new Map([["media", self]]))).toMatch(/can't read itself/);
  });
});

describe("fields that read any dimension (ADR 0043)", () => {
  it("reads a built-in column dimension, never an unknown dotted name", () => {
    const at = (field: string) =>
      FieldCondition.safeParse({ field, op: "is", value: "/contact" }).success;
    expect(at("web.page")).toBe(true);
    expect(at("order.utm_source")).toBe(true);
    expect(at("web.nope")).toBe(false);
    expect(at("platform.x")).toBe(false);
  });

  it("answers a field's whole value, as it is", () => {
    expect(FieldOutput.safeParse({ field: "web.page" }).success).toBe(true);
    expect(FieldOutput.safeParse({ field: "campaign_name" }).success).toBe(true);
    expect(FieldOutput.safeParse({ field: "campaign_name", part: 1 }).success).toBe(false);
  });

  it("knows a dimension is built in, not another field to look for", () => {
    const pages = def([
      { when: [{ field: "web.page", op: "is_set" }], then: { field: "web.page" } },
    ]);
    expect(customReads(pages)).toEqual([]);
    expect(referenceProblem(new Map([["pages", pages]]))).toBeNull();
  });

  it("follows references to what a field reads in the end", () => {
    const fields = new Map([
      ["kind", def([], { field: "web.page" })],
      [
        "lead",
        def([{ when: [{ field: "kind", op: "is", value: "Lead" }], then: { value: "yes" } }], {
          field: "platform",
        }),
      ],
    ]);
    expect(builtInReads(fields, "lead")).toEqual(["platform", "web.page"]);
    expect(dimensionReads(fields, "lead")).toEqual(["web.page"]);
    expect(dimensionReads(fields, "missing")).toEqual([]);
  });

  it("never names a field like a built-in dimension, ids included", () => {
    expect(FieldKey.safeParse("campaign_id").success).toBe(false);
    expect(FieldKey.safeParse("campaign_ids").success).toBe(true);
    const at = (field: string) => FieldCondition.safeParse({ field, op: "is_set" }).success;
    for (const id of ["campaign_id", "email.flow_id", "product.id"]) expect(at(id)).toBe(true);
  });
});
