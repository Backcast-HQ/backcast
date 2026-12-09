// Custom dimensions (ADR 0014): a brand's own fields, made of ordered if/then rules over a
// campaign's attributes or other fields. These schemas are the stored shape and the API's, and
// carry no database or Node code, so the browser can check a rule as it's typed.
import { z } from "zod";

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
  );

/** A field a rule reads: a campaign field or another custom field's key. */
const FieldRef = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, "a field name");
const Text = z.string().min(1, "can't be empty").max(500);
const Part = z.number().int().min(1).max(MAX_PART);
const Delimiter = z.string().min(1, "can't be empty").max(10);

/** Why a pattern can't be used, or null when it can. Matching ignores case. */
export function patternProblem(pattern: string): string | null {
  if (pattern.length === 0) return "can't be empty";
  if (pattern.length > MAX_PATTERN) return `at most ${MAX_PATTERN} characters`;
  try {
    new RegExp(pattern, "i");
  } catch (e) {
    // "Invalid regular expression: /(/i: Unterminated group" says only "Unterminated group".
    return e instanceof Error
      ? e.message.replace(/^Invalid regular expression: (\/.*\/[a-z]*: )?/s, "")
      : "invalid";
  }
  return slowPattern(pattern);
}

/**
 * Patterns that can take exponential time on a long name are refused, since rules run on the
 * server: a back-reference, or a repeated group holding a repeat or a choice, such as (a+)+ or
 * (a|a)*. A group that isn't repeated may hold either: ^br_(search|pmax)_ is fine.
 */
function slowPattern(pattern: string): string | null {
  if (/\\[1-9]|\\k</.test(pattern)) return "back-references (\\1) aren't supported";
  // Escapes and character classes become one plain character: what's inside them is literal.
  const bare = pattern.replace(/\\./g, "x").replace(/\[(?:[^\]\\]|\\.)*\]/g, "x");
  const open: boolean[] = []; // per open group: whether it holds a repeat or a choice
  const mark = () => {
    if (open.length > 0) open[open.length - 1] = true;
  };
  for (let i = 0; i < bare.length; i++) {
    const c = bare[i];
    const repeated = /[*+{]/.test(bare[i + 1] ?? "");
    if (c === "(") open.push(false);
    else if (c === ")") {
      const risky = open.pop() ?? false;
      if (risky && repeated) {
        return "a repeated group can't hold a repeat or a choice, such as (a+)+ or (a|b)*";
      }
      if (risky || repeated) mark();
    } else if (c === "|" || /[*+{]/.test(c ?? "")) mark();
    // "?" makes what's before it optional, a repeat of up to one; after "(" it opens a group kind.
    else if (c === "?" && bare[i - 1] !== "(") mark();
  }
  return null;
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

/** What a rule answers: a value, or one part of a field split on a delimiter. */
export const FieldOutput = z.union([
  z.object({ value: z.string().min(1, "can't be empty").max(200) }).strict(),
  z.object({ field: FieldRef, delimiter: Delimiter, part: Part }).strict(),
]);
export type FieldOutput = z.infer<typeof FieldOutput>;

export const FieldRule = z
  .object({ when: z.array(FieldCondition).max(MAX_CONDITIONS), then: FieldOutput })
  .strict();
export type FieldRule = z.infer<typeof FieldRule>;

/** A field's definition: what the editor saves and the evaluator reads. */
export const FieldDefinition = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    rules: z.array(FieldRule).max(MAX_RULES),
    fallback: FieldOutput.nullable(),
  })
  .strict();
export type FieldDefinition = z.infer<typeof FieldDefinition>;

const isCampaignField = (f: string): f is CampaignField =>
  (CAMPAIGN_FIELDS as readonly string[]).includes(f);

/** Every field a definition reads, campaign fields included, each once, in first-seen order. */
export function fieldReads(def: Pick<FieldDefinition, "rules" | "fallback">): string[] {
  const seen = new Set<string>();
  const add = (o: FieldOutput | null) => {
    if (o && "field" in o) seen.add(o.field);
  };
  for (const rule of def.rules) {
    for (const c of rule.when) seen.add(c.field);
    add(rule.then);
  }
  add(def.fallback);
  return [...seen];
}

/** The custom fields a definition reads (not campaign fields). */
export const customReads = (def: Pick<FieldDefinition, "rules" | "fallback">) =>
  fieldReads(def).filter((f) => !isCampaignField(f));

/**
 * Checks the references between a brand's fields: each one read exists, and none reads itself
 * through others. Returns the first problem in words, or null.
 */
export function referenceProblem(
  fields: ReadonlyMap<string, Pick<FieldDefinition, "rules" | "fallback">>,
): string | null {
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
