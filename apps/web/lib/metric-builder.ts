// The Fields page's metric builder (ADR 0044, Decision 9), in words and drafts. No server code:
// the builder and the cards run these in the browser. A custom metric is built in steps a person
// can read, never typed as a formula: filter one metric, or calculate one metric with another or
// with a number. One that reads a second source is a blend, which the server says as it's built.
import type {
  Calculation,
  CustomMetricChangeDetail,
  CustomMetricUnit,
  MetricNode,
  SourceConditions,
} from "@backcast/core/custom-metrics";
import type { FieldCondition, FieldMatch } from "@backcast/core/fields";
import type { ValueUnit } from "@backcast/ui";
import { CAMPAIGN_FIELD_LABELS, isCampaignField, OPERATOR_LABELS } from "./fields.ts";

/** A metric the builder offers: any metric with its source, a blend, or a custom metric. */
export interface MetricOption {
  key: string;
  /** "Spend · Google Ads", or a blend's or custom metric's own name. */
  label: string;
  /** The picker's group: a source's name, "Custom metrics" or "Blends". */
  group: string;
  unit: ValueUnit;
  /** The sources it reads, by key, sorted: one for a sourced key or custom metric. */
  sources: string[];
}

/** The groups the picker lists the team's own metrics under, after every source. */
export const CUSTOM_GROUP = "Custom metrics";

/** What a filter's condition can read, for the builder's picker. */
export interface ConditionField {
  key: string;
  label: string;
}

/** The operators a filter offers: the plain ones a field's rules have (ADR 0014). */
export const FILTER_OPERATORS = [
  "is",
  "is_not",
  "contains",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_set",
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];
const NO_VALUE: readonly FilterOperator[] = ["is_empty", "is_set"];
export const needsValue = (op: FilterOperator) => !NO_VALUE.includes(op);

export interface ConditionDraft {
  field: string;
  op: FilterOperator;
  value: string;
}

export interface SourceDraft {
  source: string;
  match: FieldMatch;
  conditions: ConditionDraft[];
}

export type OperandDraft = { kind: "metric"; key: string } | { kind: "number"; value: string };

export const CALCULATION_LABELS: Record<Calculation, { symbol: string; word: string }> = {
  add: { symbol: "+", word: "plus" },
  subtract: { symbol: "−", word: "minus" },
  multiply: { symbol: "×", word: "times" },
  divide: { symbol: "÷", word: "divided by" },
};

/** "Then multiply by": nothing, 100 for a percentage, or 1,000 per thousand. */
export const SCALES = [
  { value: 1, label: "Nothing more" },
  { value: 100, label: "× 100, for a percentage" },
  { value: 1000, label: "× 1,000, per thousand" },
] as const;

export const UNIT_LABELS: Record<CustomMetricUnit, string> = {
  count: "A count",
  currency: "An amount",
  percent: "A percent",
  ratio: "A ratio",
  seconds: "A duration",
};

export interface BuilderDraft {
  key: string;
  label: string;
  direction: "up" | "down" | "neutral";
  /** Empty: worked out from what it adds up, where it can be. */
  unit: CustomMetricUnit | "";
  how: "filter" | "calculate";
  /** Filter: the metric filtered, and its conditions per source. */
  of: string;
  where: SourceDraft[];
  /** Calculate: one side, what's done, the other side, then a scale. */
  left: OperandDraft;
  op: Calculation;
  right: OperandDraft;
  scale: number;
}

export const emptyDraft = (): BuilderDraft => ({
  key: "",
  label: "",
  direction: "up",
  unit: "",
  how: "calculate",
  of: "",
  where: [],
  left: { kind: "metric", key: "" },
  op: "divide",
  right: { kind: "metric", key: "" },
  scale: 1,
});

/** A source's conditions, starting with one empty one. */
export const emptySource = (source: string): SourceDraft => ({
  source,
  match: "all",
  conditions: [{ field: "campaign_name", op: "contains", value: "" }],
});

/**
 * Keeps a filter's conditions to the sources its metric reads: one entry each, in order, a new
 * source with one empty condition, a gone one dropped (ADR 0044: a filter says what it keeps of
 * each source it reads).
 */
export function whereFor(sources: readonly string[], where: readonly SourceDraft[]): SourceDraft[] {
  return sources.map((s) => where.find((w) => w.source === s) ?? emptySource(s));
}

function operand(o: OperandDraft): MetricNode {
  return o.kind === "metric"
    ? { kind: "metric", key: o.key }
    : { kind: "number", value: Number(o.value) };
}

const conditionOf = (c: ConditionDraft): FieldCondition =>
  needsValue(c.op)
    ? ({ field: c.field, op: c.op, value: c.value.trim() } as FieldCondition)
    : ({ field: c.field, op: c.op } as FieldCondition);

/** The definition a draft saves: the steps the builder shows, never more. */
export function draftDefinition(draft: BuilderDraft): MetricNode {
  if (draft.how === "filter") {
    const where: SourceConditions[] = draft.where.map((w) => ({
      source: w.source,
      match: w.match,
      when: w.conditions.map(conditionOf),
    }));
    return { kind: "filtered", of: { kind: "metric", key: draft.of }, where };
  }
  const step: MetricNode = {
    kind: "calculated",
    op: draft.op,
    left: operand(draft.left),
    right: operand(draft.right),
  };
  return draft.scale === 1
    ? step
    : {
        kind: "calculated",
        op: "multiply",
        left: step,
        right: { kind: "number", value: draft.scale },
      };
}

const operandOf = (node: MetricNode): OperandDraft | null =>
  node.kind === "metric"
    ? { kind: "metric", key: node.key }
    : node.kind === "number"
      ? { kind: "number", value: String(node.value) }
      : null;

/**
 * The draft of a saved definition, when it's one the builder makes: a filter of one metric with
 * plain conditions, or one calculation of metrics and numbers, perhaps then scaled. Null for any
 * other tree, which the builder shows in words but can't take apart.
 */
export function draftSteps(
  def: MetricNode,
): Pick<BuilderDraft, "how" | "of" | "where" | "left" | "op" | "right" | "scale"> | null {
  const base = emptyDraft();
  if (def.kind === "filtered") {
    if (def.of.kind !== "metric") return null;
    const where: SourceDraft[] = [];
    for (const w of def.where) {
      const conditions: ConditionDraft[] = [];
      for (const t of w.when) {
        if (!(FILTER_OPERATORS as readonly string[]).includes(t.op)) return null;
        const c = t as FieldCondition & { op: FilterOperator; value?: string };
        conditions.push({ field: c.field, op: c.op, value: c.value ?? "" });
      }
      where.push({ source: w.source, match: w.match, conditions });
    }
    return { ...base, how: "filter", of: def.of.key, where };
  }
  if (def.kind !== "calculated") return null;
  const scaled =
    def.op === "multiply" &&
    def.left.kind === "calculated" &&
    def.right.kind === "number" &&
    SCALES.some((s) => s.value === (def.right as { value: number }).value && s.value !== 1);
  const step = scaled ? (def.left as Extract<MetricNode, { kind: "calculated" }>) : def;
  const left = operandOf(step.left);
  const right = operandOf(step.right);
  if (!left || !right) return null;
  return {
    ...base,
    how: "calculate",
    left,
    op: step.op,
    right,
    scale: scaled ? (def.right as { value: number }).value : 1,
  };
}

/** What's wrong with a draft, by part of the form, before the server checks it again. */
export function builderProblems(draft: BuilderDraft, isNew: boolean): Map<string, string> {
  const out = new Map<string, string>();
  if (draft.label.trim() === "") out.set("label", "Give it a name.");
  if (isNew && !/^[a-z][a-z0-9_]{0,62}$/.test(draft.key)) {
    out.set("key", "Lowercase letters, numbers and underscores, starting with a letter.");
  }
  if (draft.how === "filter") {
    if (draft.of === "") out.set("of", "Pick the metric to filter.");
    draft.where.forEach((w, i) =>
      w.conditions.forEach((c, j) => {
        if (needsValue(c.op) && c.value.trim() === "") out.set(`where.${i}.${j}`, "Type a value.");
      }),
    );
    return out;
  }
  for (const side of ["left", "right"] as const) {
    const o = draft[side];
    if (o.kind === "metric" && o.key === "") out.set(side, "Pick a metric.");
    if (o.kind === "number" && (o.value.trim() === "" || !Number.isFinite(Number(o.value)))) {
      out.set(side, "Type a number.");
    }
  }
  if (draft.left.kind === "number" && draft.right.kind === "number") {
    out.set("right", "Calculate with at least one metric.");
  }
  if (draft.op === "divide" && draft.right.kind === "number" && Number(draft.right.value) === 0) {
    out.set("right", "Can't divide by 0.");
  }
  return out;
}

/** A condition's field in words: a campaign field, a dimension or a field, by its label. */
const fieldWords = (field: string, labels: ReadonlyMap<string, string>) =>
  isCampaignField(field) ? CAMPAIGN_FIELD_LABELS[field] : (labels.get(field) ?? field);

/** One condition in words: "Campaign name contains brand". */
function conditionWords(c: FieldCondition, labels: ReadonlyMap<string, string>): string {
  const what = `${fieldWords(c.field, labels)} ${OPERATOR_LABELS[c.op]}`;
  if ("value" in c) return `${what} “${c.value}”`;
  if ("values" in c) return `${what} ${c.values.map((v) => `“${v}”`).join(", ")}`;
  if ("pattern" in c) return `${what} ${c.pattern}`;
  if ("parts" in c) return `${what} ${c.parts} parts split on “${c.delimiter}”`;
  return what;
}

/**
 * A definition in words, as the card shows it: "Spend · Google Ads where campaign name contains
 * “brand”", "(Purchases · GA4 ÷ Sessions · GA4) × 100". `metrics` labels metric keys,
 * `fields` the dimensions and fields a condition reads, `sources` each source's name.
 */
export function definitionText(
  node: MetricNode,
  labels: {
    metrics: ReadonlyMap<string, string>;
    fields: ReadonlyMap<string, string>;
    sources: ReadonlyMap<string, string>;
  },
): string {
  const inner = (n: MetricNode) =>
    n.kind === "calculated" || n.kind === "filtered"
      ? `(${definitionText(n, labels)})`
      : definitionText(n, labels);
  switch (node.kind) {
    case "metric":
      return labels.metrics.get(node.key) ?? node.key;
    case "number":
      return node.value.toLocaleString("en-US");
    case "calculated":
      return `${inner(node.left)} ${CALCULATION_LABELS[node.op].symbol} ${inner(node.right)}`;
    case "filtered": {
      const one = node.where.length === 1;
      const each = node.where.map((w) => {
        const joiner = w.match === "any" ? " or " : " and ";
        const tests = w.when
          .flatMap((t) => ("when" in t ? t.when : [t]))
          .map((c) => conditionWords(c, labels.fields))
          .join(joiner);
        return one ? tests : `for ${labels.sources.get(w.source) ?? w.source}, ${tests}`;
      });
      return `${inner(node.of)} where ${each.join("; ")}`;
    }
  }
}

const DIRECTION_WORDS = { up: "Up is good", down: "Down is good", neutral: "Neither" } as const;

/** One custom metric change log entry in words, a line per thing it changed. */
export function metricChangeLines(
  detail: CustomMetricChangeDetail,
  describe: (node: MetricNode) => string,
): string[] {
  switch (detail.action) {
    case "created":
      return [`Made “${detail.metric.label}”: ${describe(detail.metric.definition)}`];
    case "archived":
      return ["Archived"];
    case "restored":
      return ["Restored"];
    case "edited": {
      const c = detail.changes;
      const lines: string[] = [];
      if (c.label) lines.push(`Renamed from “${c.label.from}” to “${c.label.to}”`);
      if (c.direction) {
        lines.push(
          `Changed “${DIRECTION_WORDS[c.direction.from]}” to “${DIRECTION_WORDS[c.direction.to]}”`,
        );
      }
      if (c.unit) {
        const word = (u: CustomMetricUnit) => UNIT_LABELS[u].toLowerCase();
        lines.push(`Changed from ${word(c.unit.from)} to ${word(c.unit.to)}`);
      }
      if (c.definition) lines.push(`Changed its steps to ${describe(c.definition.to)}`);
      return lines;
    }
  }
}
