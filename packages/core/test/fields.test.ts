import { describe, expect, it } from "vitest";
import {
  customReads,
  FieldCondition,
  FieldDefinition,
  FieldKey,
  fieldReads,
  patternProblem,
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

  it("explains a broken pattern in words, and limits its length", () => {
    expect(patternProblem("^br_(search|pmax)$")).toBeNull();
    expect(patternProblem("(")).toMatch(/group|parenthes/i);
    expect(patternProblem("a".repeat(201))).toBe("at most 200 characters");
    expect(patternProblem("")).toBe("can't be empty");
    expect(patternProblem("(")).not.toMatch(/^\//);
  });

  it("refuses patterns that can take exponential time", () => {
    for (const slow of [
      "^(a+)+$",
      "(x*)*y",
      "((ab)+)+",
      "(a|b+){2,}",
      "(.)\\1",
      "(?<x>a)\\k<x>",
      "(a|a)*",
      "(a?)*",
      "(\\w+\\s?)+",
    ]) {
      expect(patternProblem(slow), slow).not.toBeNull();
    }
    for (const fine of [
      "^br_(search|pmax)_",
      "(a+)b+",
      "[(+)]+",
      "\\(a+\\)+",
      "(?:brand)?_x+",
      "a{2}",
    ]) {
      expect(patternProblem(fine), fine).toBeNull();
    }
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
