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
 * - A rule answering "part N" of a field doesn't match when that part is missing or blank, and one
 *   answering a field as it is doesn't match when the field is empty.
 * - A rule can read a column dimension of the row being placed (`web.page`, ADR 0043). Blank and
 *   GA4's `(not set)` read as null, as the dimension itself answers them.
 * - "Is", "is not", "is one of" and "is none of" also ignore surrounding spaces (ADR 0043), and a
 *   list of more than a few values is tested as a set, with the same answers.
 * - A compiled lookup (ADR 0043) answers null for a row with no value at all, whatever its
 *   fallback, and isn't read on another source's rows.
 */
import { builtInReads, isGroup, isSourceDimension, patternTest } from "@backcast/core/fields";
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
  /** For a compiled lookup (ADR 0043): the one source and dimension it names the values of. */
  lookup?: { source: string; dimension: string };
}

/** A row's column dimension values by key (`web.page`), as the query read them. */
export type RowDimensions = Readonly<Record<string, string | null>>;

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
/** How equality compares: ignoring case and surrounding spaces. */
const same = (s: string) => s.trim().toLowerCase();

/** Lists longer than this are tested as a set (a compiled lookup can hold 10,000 keys). */
const SET_OVER = 8;
const sets = new WeakMap<readonly string[], ReadonlySet<string>>();
function oneOf(values: readonly string[], v: string): boolean {
  const x = same(v);
  if (values.length <= SET_OVER) return values.some((y) => same(y) === x);
  let set = sets.get(values);
  if (!set) sets.set(values, (set = new Set(values.map(same))));
  return set.has(x);
}

/** A read the row's source doesn't carry: not a value, not even an empty one. */
const MISSING = Symbol("missing");

/** A column dimension's value as results give it: blank and GA4's `(not set)` are null. */
export function dimensionValue(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim() === "" || value === "(not set)") {
    return null;
  }
  return value;
}

/**
 * The values of every field for one campaign, or one row's dimension values, computed on demand
 * and remembered. `value(key)` throws when a field reads itself, which saving already refuses.
 */
export function fieldValues(
  fields: FieldSet,
  campaign: Campaign,
  dims: RowDimensions = {},
  /**
   * Whether the row's source carries a built-in read (ADR 0043, settled at build): a condition on
   * one it doesn't is not met, whatever its operator, and an output of one gives no value, so the
   * next rule is tried. Absent, every read is carried, as before.
   */
  carried?: (field: string) => boolean,
  /** Told each raw value a lookup had no entry for (ADR 0043, `meta.lookups`). */
  unmatched?: (lookup: string, raw: string) => void,
): (key: string) => string | null {
  const memo = new Map<string, string | null>();
  const visiting = new Set<string>();

  const read = (field: string): string | null | typeof MISSING => {
    if (CAMPAIGN_KEYS.has(field)) {
      if (carried && !carried(field)) return MISSING;
      const v = campaign[field as CampaignField];
      return v === null || v.trim() === "" ? null : v;
    }
    if (isSourceDimension(field)) {
      if (carried && !carried(field)) return MISSING;
      return dimensionValue(dims[field]);
    }
    // A lookup isn't read on another source's rows (ADR 0043, Decision 3).
    if (carried && fields.get(field)?.lookup && !carried(field)) return MISSING;
    return value(field);
  };

  const test = (c: FieldCondition): boolean => {
    const v = read(c.field);
    if (v === MISSING) return false;
    switch (c.op) {
      case "is":
        return v !== null && same(v) === same(c.value);
      case "is_not":
        return v === null || same(v) !== same(c.value);
      case "is_one_of":
        return v !== null && oneOf(c.values, v);
      case "is_none_of":
        return v === null || !oneOf(c.values, v);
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
    const read_ = read(o.field);
    const v = read_ === MISSING ? null : read_;
    if (!("part" in o)) return v;
    const part = v?.split(o.delimiter)[o.part - 1]?.trim();
    return part ? part : null;
  };

  function value(key: string): string | null {
    if (memo.has(key)) return memo.get(key) ?? null;
    const def = fields.get(key);
    if (!def) return null;
    if (visiting.has(key)) throw new Error(`${key} reads itself`);
    // A lookup's row with no value is null, whatever the fallback (ADR 0043, Decision 4).
    let raw: string | null = null;
    if (def.lookup) {
      const read_ = read(def.lookup.dimension);
      if (read_ === MISSING || read_ === null) {
        memo.set(key, null);
        return null;
      }
      raw = read_;
    }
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
    if (!matched && raw !== null) unmatched?.(key, raw);
    visiting.delete(key);
    memo.set(key, result);
    return result;
  }

  return value;
}

/**
 * What a binding must carry for a field to split it, as every field worked before lookup tables
 * (ADR 0014): a campaign. Used with BACKCAST_LOOKUP_TABLES off, when no field can read more.
 */
export function fieldNeeds(fields: FieldSet, key: string): string[] {
  const reads = builtInReads(fields, key);
  const columns = reads.filter(isSourceDimension);
  const campaign =
    columns.length === 0 || reads.includes("campaign_name") || reads.includes("campaign_type");
  return [...(campaign ? ["campaign_name"] : []), ...columns];
}

/** A built-in read as a binding carries it: a campaign's name and type both need a campaign. */
const asCarried = (read: string): string | null =>
  isSourceDimension(read)
    ? read
    : read === "campaign_name" || read === "campaign_type"
      ? "campaign_name"
      : null; // the platform and account come with every row's connection

/**
 * What a field reads that a source may or may not carry (ADR 0043, settled at build), through the
 * fields it reads: each column dimension, and `campaign_name` for a campaign's name or type. The
 * platform and account come with every row, so a field reading only them applies everywhere. A
 * source carrying none of these still groups by the field, under its fallback.
 */
export function fieldReadsOf(fields: FieldSet, key: string): string[] {
  return [...new Set(builtInReads(fields, key).flatMap((r) => asCarried(r) ?? []))];
}

/**
 * What a field's fallback reads, through the fields it reads: on a source that carries none of
 * the field's reads, the fallback alone answers, and when it reads what that source lacks there's
 * nothing to group by (`not_by_dimension`).
 */
export function fallbackReadsOf(fields: FieldSet, key: string): string[] {
  const fallback = fields.get(key)?.fallback;
  if (!fallback || "value" in fallback) return [];
  const carried = asCarried(fallback.field);
  if (carried !== null) return [carried];
  if (CAMPAIGN_KEYS.has(fallback.field)) return [];
  return fieldReadsOf(fields, fallback.field);
}
