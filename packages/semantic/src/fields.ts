/**
 * Evaluates custom dimensions (ADR 0014) for one campaign. Pure, with no database code, so the
 * Fields page runs the same rules in the browser for its live preview as the query runs here.
 *
 * - Rules run in order; the first whose conditions hold answers. A rule's conditions hold when all
 *   of them do, or with `match: "any"` when any does; a group inside combines its own conditions
 *   its own way. A rule with no conditions holds for every campaign. The fallback answers when no
 *   rule does; with no fallback the value is null ("(not set)").
 * - Text comparisons ignore case. An empty field reads as null.
 * - "Is not" and "is none of" match a null field. Every other test fails on one.
 * - A rule answering "part N" of a field doesn't match when that part is missing or blank.
 */
import { isGroup, patternTest } from "@backcast/core/fields";
import type {
  CampaignField,
  FieldCondition,
  FieldMatch,
  FieldOutput,
  FieldRule,
  FieldTest,
} from "@backcast/core/fields";

/** What a rule can read from a campaign. */
export type Campaign = Readonly<Record<CampaignField, string | null>>;

export interface FieldRules {
  rules: readonly FieldRule[];
  fallback: FieldOutput | null;
}

/** A brand's fields by key, as the evaluator reads them. */
export type FieldSet = ReadonlyMap<string, FieldRules>;

const CAMPAIGN_KEYS = new Set<string>([
  "campaign_name",
  "campaign_type",
  "platform",
  "account_name",
]);

// Patterns run on RE2 (linear time), compiled once each.
const patterns = new Map<string, (text: string) => boolean>();
function pattern(source: string): (text: string) => boolean {
  let test = patterns.get(source);
  if (!test) {
    test = patternTest(source);
    if (patterns.size > 500) patterns.clear();
    patterns.set(source, test);
  }
  return test;
}

const lower = (s: string) => s.toLowerCase();

/**
 * The values of every field for one campaign, computed on demand and remembered. `value(key)`
 * throws when a field reads itself, which saving already refuses.
 */
export function fieldValues(fields: FieldSet, campaign: Campaign): (key: string) => string | null {
  const memo = new Map<string, string | null>();
  const visiting = new Set<string>();

  const read = (field: string): string | null => {
    if (CAMPAIGN_KEYS.has(field)) {
      const v = campaign[field as CampaignField];
      return v === null || v.trim() === "" ? null : v;
    }
    return value(field);
  };

  const test = (c: FieldCondition): boolean => {
    const v = read(c.field);
    switch (c.op) {
      case "is":
        return v !== null && lower(v) === lower(c.value);
      case "is_not":
        return v === null || lower(v) !== lower(c.value);
      case "is_one_of":
        return v !== null && c.values.some((x) => lower(x) === lower(v));
      case "is_none_of":
        return v === null || !c.values.some((x) => lower(x) === lower(v));
      case "contains":
        return v !== null && lower(v).includes(lower(c.value));
      case "starts_with":
        return v !== null && lower(v).startsWith(lower(c.value));
      case "ends_with":
        return v !== null && lower(v).endsWith(lower(c.value));
      case "is_empty":
        return v === null;
      case "is_set":
        return v !== null;
      case "has_parts":
        return v !== null && v.split(c.delimiter).length >= c.parts;
      case "matches":
        return v !== null && pattern(c.pattern)(v);
    }
  };

  const holdsAll = (tests: readonly FieldTest[], match: FieldMatch): boolean =>
    match === "any"
      ? tests.some((t) => (isGroup(t) ? holdsAll(t.when, t.op) : test(t)))
      : tests.every((t) => (isGroup(t) ? holdsAll(t.when, t.op) : test(t)));

  // An empty list holds for every campaign, whichever way it's combined.
  const holds = (rule: FieldRule): boolean =>
    rule.when.length === 0 || holdsAll(rule.when, rule.match ?? "all");

  const output = (o: FieldOutput): string | null => {
    if ("value" in o) return o.value;
    const v = read(o.field);
    const part = v?.split(o.delimiter)[o.part - 1]?.trim();
    return part ? part : null;
  };

  function value(key: string): string | null {
    if (memo.has(key)) return memo.get(key) ?? null;
    const def = fields.get(key);
    if (!def) return null;
    if (visiting.has(key)) throw new Error(`${key} reads itself`);
    visiting.add(key);
    let result: string | null = null;
    let matched = false;
    for (const rule of def.rules) {
      if (!holds(rule)) continue;
      const answer = output(rule.then);
      if (answer === null) continue; // a missing part: try the next rule
      result = answer;
      matched = true;
      break;
    }
    if (!matched && def.fallback) result = output(def.fallback);
    visiting.delete(key);
    memo.set(key, result);
    return result;
  }

  return value;
}
