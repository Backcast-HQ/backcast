// Custom dimensions (ADR 0014): a brand's own fields, made of ordered if/then rules over a
// campaign's attributes or other fields. These schemas are the stored shape and the API's, and
// carry no database or Node code, so the browser can check a rule as it's typed.
import { RE2JS } from "re2js";
import { z } from "zod";
import { isColumnDimension } from "./dimensions.ts";
import { isPickedDimensionKey } from "./source-fields.ts";

export { COLUMN_DIMENSION_KEYS, isColumnDimension } from "./dimensions.ts";

/** What a rule can read from a campaign, besides other custom fields. */
export const CAMPAIGN_FIELDS = [
  "campaign_name",
  "campaign_type",
  "platform",
  "account_name",
] as const;
export type CampaignField = (typeof CAMPAIGN_FIELDS)[number];

/** Plain-language operators first; the pattern one last, for people who know regular expressions. */
export const FIELD_OPERATORS = [
  "is",
  "is_not",
  "is_one_of",
  "is_none_of",
  "contains",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_set",
  "has_parts",
  "matches",
] as const;
export type FieldOperator = (typeof FIELD_OPERATORS)[number];

/** The longest pattern a rule may hold. */
export const MAX_PATTERN = 200;
/** The highest part number a rule may split out or count. */
export const MAX_PART = 64;
export const MAX_RULES = 100;
export const MAX_CONDITIONS = 10;

/** A field's key: what queries name it by. Lowercase, and never a campaign field's name. */
export const FieldKey = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,62}$/,
    "lowercase letters, numbers and underscores, starting with a letter",
  )
  .refine(
    (k) => !(CAMPAIGN_FIELDS as readonly string[]).includes(k),
    "that name is a campaign field",
  )
  .refine((k) => !isColumnDimension(k), "that name is a built-in dimension");

/**
 * A source's own dimension a rule can read: a built-in column dimension (ADR 0043), or a
 * dimension a team picked from a source (`ga4.custom_event.form_id`, ADR 0044), read from its
 * rows the same way.
 */
export const isSourceDimension = (d: string): boolean =>
  isColumnDimension(d) || isPickedDimensionKey(d);

/**
 * A field a rule reads: a campaign field, another custom field's key, or a source's own
 * dimension such as `web.page`, `order.utm_source` (ADR 0043) or a picked one (ADR 0044). Where a field reading a
 * dimension applies is worked out from what it reads (`fieldNeeds` in the semantic layer).
 */
const FieldRef = z
  .string()
  .refine((f) => /^[a-z][a-z0-9_]{0,62}$/.test(f) || isSourceDimension(f), "a field name");
const Text = z.string().min(1, "can't be empty").max(500);
const Part = z.number().int().min(1).max(MAX_PART);
const Delimiter = z.string().min(1, "can't be empty").max(10);

/**
 * Compiles a pattern for RE2, which matches in time linear in the text, so no pattern can hang
 * the server however it's written. RE2 has no back-references or look-arounds. Matching ignores
 * case. Throws on a pattern RE2 can't use; patternProblem says why in words.
 */
function compile(pattern: string): RE2JS {
  return RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE);
}

/**
 * The highest count a pattern may repeat by, as in a{20}. RE2's time is linear in the text but
 * grows with the compiled pattern too, which a large count inflates.
 */
export const MAX_REPEAT = 100;
/** The most steps a compiled pattern may have. */
const MAX_PROGRAM = 1000;
/** The most of a value a pattern reads. Campaign names are far shorter. */
const MAX_TESTED = 255;

/** Why a pattern can't be used, or null when it can. */
export function patternProblem(pattern: string): string | null {
  if (pattern.length === 0) return "can't be empty";
  if (pattern.length > MAX_PATTERN) return `at most ${MAX_PATTERN} characters`;
  const counts = pattern.replace(/\\./g, "").matchAll(/\{(\d+)(?:,(\d*))?\}/g);
  for (const [, low, high] of counts) {
    if (Number(low) > MAX_REPEAT || Number(high ?? 0) > MAX_REPEAT) {
      return `repeat counts go up to ${MAX_REPEAT}`;
    }
  }
  try {
    // Matching time grows with the compiled program as well as the text, so its size is capped.
    // A pattern such as ^br_(search|shopping)_ compiles to about 30 steps.
    if (compile(pattern).programSize() > MAX_PROGRAM) {
      return "too complex: use fewer or smaller repeat counts";
    }
    return null;
  } catch (e) {
    // "error parsing regexp: missing closing ): `(?i)(`" says "missing closing ): `(`".
    return e instanceof Error
      ? e.message.replace(/^error parsing regexp: /, "").replace("`(?i)", "`")
      : "invalid";
  }
}

/** A test for whether a pattern occurs in a text. The pattern must have passed patternProblem. */
export function patternTest(pattern: string): (text: string) => boolean {
  const re = compile(pattern);
  return (text) => re.matcher(text.slice(0, MAX_TESTED)).find();
}

export const FieldCondition = z.discriminatedUnion("op", [
  z
    .object({
      field: FieldRef,
      op: z.enum(["is", "is_not", "contains", "starts_with", "ends_with"]),
      value: Text,
    })
    .strict(),
  z
    .object({
      field: FieldRef,
      op: z.enum(["is_one_of", "is_none_of"]),
      values: z.array(Text).min(1).max(200),
    })
    .strict(),
  z.object({ field: FieldRef, op: z.enum(["is_empty", "is_set"]) }).strict(),
  z
    .object({ field: FieldRef, op: z.literal("has_parts"), delimiter: Delimiter, parts: Part })
    .strict(),
  z
    .object({ field: FieldRef, op: z.literal("matches"), pattern: z.string() })
    .strict()
    .superRefine((c, ctx) => {
      const problem = patternProblem(c.pattern);
      if (problem) ctx.addIssue({ code: "custom", path: ["pattern"], message: problem });
    }),
]);
export type FieldCondition = z.infer<typeof FieldCondition>;

/**
 * What a rule answers: a value, one part of a field split on a delimiter, or a field's whole value
 * as it is (ADR 0043: "otherwise, the campaign name as it is").
 */
export const FieldOutput = z.union([
  z.object({ value: z.string().min(1, "can't be empty").max(200) }).strict(),
  z.object({ field: FieldRef, delimiter: Delimiter, part: Part }).strict(),
  z.object({ field: FieldRef }).strict(),
]);
export type FieldOutput = z.infer<typeof FieldOutput>;

/** How a rule or a group combines its conditions: every one must hold, or at least one. */
export const FIELD_MATCHES = ["all", "any"] as const;
export type FieldMatch = (typeof FIELD_MATCHES)[number];

/**
 * A group of conditions inside a rule, combined its own way: all of them or any of them. It sits
 * in a rule's list like one condition, so a rule can say "platform is Google Ads, and the name
 * contains brand or search". A group holds conditions only, never another group.
 */
export const FieldGroup = z
  .object({
    op: z.enum(FIELD_MATCHES),
    when: z.array(FieldCondition).min(1, "add a condition").max(MAX_CONDITIONS),
  })
  .strict();
export type FieldGroup = z.infer<typeof FieldGroup>;

/** One entry in a rule's list: a condition, or a group of them. */
export const FieldTest = z.discriminatedUnion("op", [...FieldCondition.options, FieldGroup]);
export type FieldTest = z.infer<typeof FieldTest>;

export const isGroup = (t: FieldTest): t is FieldGroup => t.op === "all" || t.op === "any";

/**
 * One rule: when its list holds, it answers `then`. The list holds when all of it does, or with
 * `match: "any"` when any of it does. An empty list holds for every campaign. A rule saved before
 * `match` existed has none, which reads as "all".
 */
export const FieldRule = z
  .object({
    match: z.enum(FIELD_MATCHES).optional(),
    when: z.array(FieldTest).max(MAX_CONDITIONS),
    then: FieldOutput,
  })
  .strict();
export type FieldRule = z.infer<typeof FieldRule>;

/** Every condition a rule tests, groups opened, in order. */
export function conditionsOf(rule: { readonly when: readonly FieldTest[] }): FieldCondition[] {
  return rule.when.flatMap((t) => (isGroup(t) ? t.when : [t]));
}

/** A field's definition: what the editor saves and the evaluator reads. */
export const FieldDefinition = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    rules: z.array(FieldRule).max(MAX_RULES),
    fallback: FieldOutput.nullable(),
  })
  .strict();
export type FieldDefinition = z.infer<typeof FieldDefinition>;

/** What reading a field's references needs: its rules and fallback, read only. */
export interface RulesOf {
  rules: readonly FieldRule[];
  fallback: FieldOutput | null;
}

const isCampaignField = (f: string): f is CampaignField =>
  (CAMPAIGN_FIELDS as readonly string[]).includes(f);

/**
 * Whether a read is built in (a campaign field or a source's own dimension), not another custom
 * field.
 */
export const isBuiltInRead = (f: string): boolean => isCampaignField(f) || isSourceDimension(f);

/** Every field a definition reads, campaign fields included, each once, in first-seen order. */
export function fieldReads(def: RulesOf): string[] {
  const seen = new Set<string>();
  const add = (o: FieldOutput | null) => {
    if (o && "field" in o) seen.add(o.field);
  };
  for (const rule of def.rules) {
    for (const c of conditionsOf(rule)) seen.add(c.field);
    add(rule.then);
  }
  add(def.fallback);
  return [...seen];
}

/** The custom fields a definition reads (not campaign fields or built-in dimensions). */
export const customReads = (def: RulesOf) => fieldReads(def).filter((f) => !isBuiltInRead(f));

/**
 * The built-in reads (campaign fields and column dimensions) a field depends on, through every
 * field it reads, sorted. A missing field adds nothing; referenceProblem reports it.
 */
export function builtInReads(fields: ReadonlyMap<string, RulesOf>, key: string): string[] {
  const out = new Set<string>();
  const seen = new Set<string>();
  const visit = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    const def = fields.get(k);
    if (!def) return;
    for (const read of fieldReads(def)) {
      if (isBuiltInRead(read)) out.add(read);
      else visit(read);
    }
  };
  visit(key);
  return [...out].sort();
}

/** The sources' own dimensions a field reads, through the fields it reads (ADR 0043, 0044). */
export const dimensionReads = (fields: ReadonlyMap<string, RulesOf>, key: string): string[] =>
  builtInReads(fields, key).filter(isSourceDimension);

/**
 * Checks the references between a brand's fields: each one read exists, and none reads itself
 * through others. Returns the first problem in words, or null.
 */
export function referenceProblem(fields: ReadonlyMap<string, RulesOf>): string | null {
  for (const [key, def] of fields) {
    for (const read of customReads(def)) {
      if (!fields.has(read)) return `${key} reads ${read}, which doesn't exist`;
    }
  }
  const done = new Set<string>();
  const visit = (key: string, path: string[]): string | null => {
    if (path.includes(key)) return `${[...path, key].join(" reads ")}: a field can't read itself`;
    if (done.has(key)) return null;
    const def = fields.get(key);
    for (const read of def ? customReads(def) : []) {
      const problem = visit(read, [...path, key]);
      if (problem) return problem;
    }
    done.add(key);
    return null;
  };
  for (const key of fields.keys()) {
    const problem = visit(key, []);
    if (problem) return problem;
  }
  return null;
}
