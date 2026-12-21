// The Fields page's words and its live preview (ADR 0014). No server code: the editor runs this in
// the browser, with the same evaluator the reports use.
import {
  CAMPAIGN_FIELDS,
  conditionsOf,
  customReads,
  FieldDefinition,
  FieldKey,
  isGroup,
  MAX_PART,
  patternProblem,
  referenceProblem,
  type CampaignField,
  type FieldCondition,
  type FieldOperator,
  type FieldOutput,
  type FieldMatch,
  type FieldRule,
  type FieldTest,
} from "@backcast/core/fields";
import {
  fieldValues,
  type Campaign,
  type FieldRules,
  type RowDimensions,
} from "@backcast/semantic/fields";

export const CAMPAIGN_FIELD_LABELS: Record<CampaignField, string> = {
  campaign_name: "Campaign name",
  campaign_type: "Campaign type",
  platform: "Platform",
  account_name: "Account name",
};

/** In the order the editor offers them: plain words first, the pattern last and marked. */
export const OPERATOR_LABELS: Record<FieldOperator, string> = {
  is: "is",
  is_not: "is not",
  is_one_of: "is one of",
  is_none_of: "is none of",
  contains: "contains",
  starts_with: "starts with",
  ends_with: "ends with",
  is_empty: "is empty",
  is_set: "is set",
  has_parts: "has at least",
  matches: "matches pattern (advanced)",
};

export const isCampaignField = (f: string): f is CampaignField =>
  (CAMPAIGN_FIELDS as readonly string[]).includes(f);

/** A field as the page passes it to the browser. */
export interface FieldView extends FieldRules {
  id: string;
  key: string;
  label: string;
  enabled: boolean;
  source: "brand" | "template";
  overridesTemplate: boolean;
}

/** A campaign as the preview reads it: what rules see, and its last 30 days. */
export interface PreviewCampaign {
  campaign: Campaign;
  /**
   * For a field over a dimension (ADR 0043): the row's value of it. `spend` then holds the
   * dimension's ranking input and `clicks` is 0.
   */
  dims?: RowDimensions;
  /** In the brand's currency; null when a day had no exchange rate. */
  spend: string | null;
  clicks: string;
}

/**
 * One source's values of a dimension over the preview's days, ranked by its own input (ADR 0043,
 * Decision 5), as the page passes them to the browser.
 */
export interface DimensionPreview {
  platform: string;
  /** The source's name for people. */
  source: string;
  /** The ranking input's label and unit, such as "Page views". */
  measure: { label: string; unit: "currency" | "count" };
  rows: readonly { value: string | null; total: string | null }[];
}

/** A source's ranked values as the preview reads them: one row per value, on that source. */
export function dimensionRows(dimension: string, set: DimensionPreview): PreviewCampaign[] {
  return set.rows.map((r) => ({
    campaign: {
      campaign_name: null,
      campaign_type: null,
      platform: set.platform,
      account_name: null,
    },
    dims: { [dimension]: r.value },
    spend: r.total,
    clicks: "0",
  }));
}

/** A field's name in words: a campaign field's label, a dimension's, or a custom field's own. */
export function fieldLabel(field: string, labels: ReadonlyMap<string, string>): string {
  return isCampaignField(field) ? CAMPAIGN_FIELD_LABELS[field] : (labels.get(field) ?? field);
}

/** A key made from a label: "Funnel stage" becomes funnel_stage. */
export function keyFromLabel(label: string): string {
  const key = label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, 63)
    .replace(/_+$/, "");
  return isCampaignField(key) ? `${key}_field` : key;
}

/** A new condition with the operands its operator needs. */
export function conditionFor(
  field: string,
  op: FieldOperator,
  from?: FieldCondition,
): FieldCondition {
  const text =
    from && "value" in from ? from.value : from && "values" in from ? (from.values[0] ?? "") : "";
  switch (op) {
    case "is":
    case "is_not":
    case "contains":
    case "starts_with":
    case "ends_with":
      return { field, op, value: text };
    case "is_one_of":
    case "is_none_of":
      return { field, op, values: from && "values" in from ? from.values : text ? [text] : [] };
    case "is_empty":
    case "is_set":
      return { field, op };
    case "has_parts":
      return { field, op, delimiter: "_", parts: 2 };
    case "matches":
      return { field, op, pattern: from && "pattern" in from ? from.pattern : "" };
  }
}

export const emptyRule = (): FieldRule => ({
  when: [{ field: "campaign_name", op: "contains", value: "" }],
  then: { value: "" },
});

/** How the editor and the card say "all" and "any" between conditions. */
export const MATCH_WORDS: Record<FieldMatch, { joiner: string; label: string }> = {
  all: { joiner: "and", label: "all" },
  any: { joiner: "or", label: "any" },
};

/** A new group inside a rule: the other way round from the rule, which is why it's wanted. */
export const emptyGroup = (rule: FieldMatch): FieldTest => ({
  op: rule === "any" ? "all" : "any",
  when: [
    { field: "campaign_name", op: "contains", value: "" },
    { field: "campaign_name", op: "contains", value: "" },
  ],
});

const cleanCondition = (c: FieldCondition): FieldCondition =>
  "values" in c ? { ...c, values: c.values.map((v) => v.trim()).filter(Boolean) } : c;

/** A draft as it's checked and saved: each "one of" value trimmed, blank ones dropped. */
export function cleanDraft<T extends FieldRules>(draft: T): T {
  return {
    ...draft,
    rules: draft.rules.map((rule) => ({
      ...rule,
      when: rule.when.map((t) =>
        isGroup(t) ? { ...t, when: t.when.map(cleanCondition) } : cleanCondition(t),
      ),
    })),
  };
}

/** Each problem in a draft, by its path ("rules.0.when.1.value"), in words. */
export function draftProblems(
  key: string,
  draft: FieldRules & { label: string },
  others: ReadonlyMap<string, FieldRules>,
): Map<string, string> {
  const problems = new Map<string, string>();
  const keyCheck = FieldKey.safeParse(key);
  if (!keyCheck.success) problems.set("key", keyCheck.error.issues[0]?.message ?? "invalid");
  const parsed = FieldDefinition.safeParse(draft);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      let path = issue.path.join(".");
      let message = issue.message;
      // An output is a union, so a part that isn't a whole number fails every branch, or reads as
      // a whole value with keys too many, and is reported on the output; the part number is the
      // only control that can cause that.
      if (
        (issue.code === "invalid_union" || issue.code === "unrecognized_keys") &&
        /^(fallback|rules\.\d+\.then)$/.test(path)
      ) {
        path = `${path}.part`;
        message = `a whole number from 1 to ${MAX_PART}`;
      }
      if (!problems.has(path)) problems.set(path, message);
    }
  }
  // A pattern's problem in its own words, as typed.
  const patternAt = (c: FieldCondition, path: string) => {
    if (c.op !== "matches") return;
    const problem = patternProblem(c.pattern);
    if (problem) problems.set(`${path}.pattern`, problem);
  };
  draft.rules.forEach((rule, r) =>
    rule.when.forEach((t, i) => {
      if (isGroup(t)) t.when.forEach((c, j) => patternAt(c, `rules.${r}.when.${i}.when.${j}`));
      else patternAt(t, `rules.${r}.when.${i}`);
    }),
  );
  const all = new Map(others);
  all.set(key, draft);
  const reference = referenceProblem(all);
  if (reference && customReads(draft).length > 0) problems.set("references", reference);
  return problems;
}

export interface Bucket {
  /** Null: no rule gave a value. */
  value: string | null;
  campaigns: number;
  spend: number;
  clicks: number;
  /** A few of its campaigns' names, biggest spend first. */
  examples: string[];
}

export interface Preview {
  buckets: Bucket[];
  totalSpend: number;
  /** Campaigns whose spend had no exchange rate on some day, left out of the spend. */
  unconverted: number;
  /** Set when the rules can't be run (a field reading itself). */
  error?: string;
}

/**
 * What a field resolves to over the preview's campaigns: spend and clicks per value, biggest
 * first, and "(not set)" last, with examples so the next rule is easy to write. Display only:
 * the numbers are rounded as the page shows them, never stored.
 */
export function preview(
  key: string,
  draft: FieldRules,
  others: ReadonlyMap<string, FieldRules>,
  campaigns: readonly PreviewCampaign[],
): Preview {
  const fields = new Map(others);
  fields.set(key, draft);
  const broken = draft.rules.some((r) =>
    conditionsOf(r).some((c) => c.op === "matches" && patternProblem(c.pattern) !== null),
  );
  if (broken) {
    return { buckets: [], totalSpend: 0, unconverted: 0, error: "a pattern above needs fixing" };
  }
  // An empty group can't be saved, and "all of nothing" would preview as matching everything.
  if (draft.rules.some((r) => r.when.some((t) => isGroup(t) && t.when.length === 0))) {
    return { buckets: [], totalSpend: 0, unconverted: 0, error: "a group above needs a condition" };
  }
  const byValue = new Map<string | null, Bucket>();
  let totalSpend = 0;
  let unconverted = 0;
  try {
    for (const c of campaigns) {
      // A dimension row carries its one dimension and the platform: nothing of a campaign.
      const dims = c.dims;
      const carried = dims
        ? (f: string) => f === "platform" || f === "account_name" || Object.hasOwn(dims, f)
        : undefined;
      const value = fieldValues(fields, c.campaign, dims, carried)(key);
      const bucket = byValue.get(value) ?? {
        value,
        campaigns: 0,
        spend: 0,
        clicks: 0,
        examples: [],
      };
      byValue.set(value, bucket);
      bucket.campaigns += 1;
      bucket.clicks += Number(c.clicks);
      if (c.spend === null) unconverted += 1;
      else {
        bucket.spend += Number(c.spend);
        totalSpend += Number(c.spend);
      }
      // An example is the campaign's name, or the dimension's own value.
      const example = c.dims ? Object.values(c.dims)[0] : c.campaign.campaign_name;
      if (bucket.examples.length < 3 && example) bucket.examples.push(example);
    }
  } catch (e) {
    return {
      buckets: [],
      totalSpend: 0,
      unconverted: 0,
      error: e instanceof Error ? e.message : "these rules can't run",
    };
  }
  const buckets = [...byValue.values()].sort((a, b) =>
    a.value === null
      ? 1
      : b.value === null
        ? -1
        : b.spend - a.spend || a.value.localeCompare(b.value),
  );
  return { buckets, totalSpend, unconverted };
}

/** Every value a field's rules and fallback answer, as typed. */
export function outputValues(def: {
  rules: readonly FieldRule[];
  fallback: FieldOutput | null;
}): string[] {
  return [...def.rules.map((r) => r.then), def.fallback].flatMap((o) =>
    o && "value" in o ? [o.value] : [],
  );
}

/** A rule's answer, in words, for the card. */
export function outputText(o: FieldOutput | null, labels: ReadonlyMap<string, string>): string {
  if (o === null) return "no value";
  if ("value" in o) return `“${o.value}”`;
  if (!("part" in o)) return `${fieldLabel(o.field, labels)} as it is`;
  return `part ${o.part} of ${fieldLabel(o.field, labels)}, split on “${o.delimiter}”`;
}

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

/** What a copy did, in words. */
export function copiedText(result: { copied: number; skipped: number }): string {
  if (result.copied === 0 && result.skipped === 0) return "That brand has no fields of its own.";
  const copied = `Copied ${plural(result.copied, "field")}.`;
  return result.skipped > 0
    ? `${copied} Kept ${plural(result.skipped, "field")} this brand already had.`
    : copied;
}

/** A rule's conditions in words, a group in brackets: "A, and (B, or C)". */
export function ruleText(rule: FieldRule, labels: ReadonlyMap<string, string>): string {
  if (rule.when.length === 0) return "Every campaign";
  const join = (parts: string[], word: string) => parts.join(`, ${word} `);
  return join(
    rule.when.map((t) =>
      isGroup(t)
        ? `(${join(
            t.when.map((c) => conditionText(c, labels)),
            MATCH_WORDS[t.op].joiner,
          )})`
        : conditionText(t, labels),
    ),
    MATCH_WORDS[rule.match ?? "all"].joiner,
  );
}

export function conditionText(c: FieldCondition, labels: ReadonlyMap<string, string>): string {
  const field = fieldLabel(c.field, labels);
  const op = OPERATOR_LABELS[c.op].replace(" (advanced)", "");
  if ("value" in c) return `${field} ${op} “${c.value}”`;
  if ("values" in c) return `${field} ${op} ${c.values.map((v) => `“${v}”`).join(", ")}`;
  if (c.op === "has_parts")
    return `${field} has at least ${c.parts} parts split on “${c.delimiter}”`;
  if (c.op === "matches") return `${field} matches /${c.pattern}/`;
  return `${field} ${op}`;
}
