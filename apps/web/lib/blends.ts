// The Fields page's blends (ADR 0042, Decision 4), in words. No server code: the cards and the
// editor run these in the browser. A blend is the team's own total of sources, so everything here
// says what it's made of: each part by its metric and source, and every change in its log.
import {
  BlendKey,
  blendParts,
  MAX_BLEND_PARTS,
  type BlendChangeDetail,
  type BlendDefinition,
  type BlendDirection,
  type BlendPartRef,
} from "@backcast/core/blends";
import type { MetricNode } from "@backcast/core/custom-metrics";
import type { ValueUnit } from "@backcast/ui";

export const DIRECTION_LABELS: Record<BlendDirection, string> = {
  up: "Up is good",
  down: "Down is good",
  neutral: "Neither",
};

/** A ratio's multipliers the editor offers, in words. */
export const MULTIPLIERS: readonly { value: number; label: string }[] = [
  { value: 1, label: "None (× 1)" },
  { value: 100, label: "Percent (× 100)" },
  { value: 1000, label: "Per thousand (× 1,000)" },
];

/** A part the brand can pick: one metric from one of its sources. */
export interface PartOption {
  /** `<metric>@<source>`. */
  key: string;
  /** "Spend · Meta Ads". */
  label: string;
  /** The metric's name, "Spend", and its source's, "Meta Ads". */
  metric: string;
  source: string;
  unit: ValueUnit;
}

/** One part of a blend, with its value over the card's days. */
export interface PartView extends BlendPartRef {
  label: string;
  unit: ValueUnit;
  /** In the brand's currency; null for no data. */
  value: string | null;
}

/** One entry of a blend's change log, in words. */
export interface ChangeView {
  id: string;
  /** ISO time, and as people read it. */
  at: string;
  atText: string;
  by: string | null;
  lines: string[];
}

/** A blend as the page passes it to the browser. */
export interface BlendView {
  id: string;
  key: string;
  label: string;
  direction: BlendDirection;
  definition: BlendDefinition;
  unit: ValueUnit;
  /** The blend's value over the card's days, or null for no data. */
  value: string | null;
  parts: PartView[];
  archived: boolean;
  /** The ready-made blend it was accepted from, if any, and that template's name. */
  templateKey: string | null;
  templateLabel: string | null;
  madeBy: string | null;
  madeAt: string;
  madeAtText: string;
  changedBy: string | null;
  changedAt: string;
  changedAtText: string;
  /** Why its value may count something twice, or can't be worked out, in words. */
  notes: string[];
  changes: ChangeView[];
  /**
   * What reads a brand's blend, in words ("the report “Paid”", "a target on “Autumn”"): while
   * anything does, it can be archived but not deleted (ADR 0042). Empty for a template.
   */
  readers: string[];
}

/**
 * A ready-made blend Backcast offers the brand (ADR 0042, Decision 5): a suggestion, off until a
 * person accepts it, shown with each part and the part's own value. The blend's value comes only
 * once it's accepted, from the semantic layer, as every blend's does.
 */
export interface OfferView {
  id: string;
  key: string;
  label: string;
  direction: BlendDirection;
  definition: BlendDefinition;
  /** Each part with its value over the card's days. */
  parts: PartView[];
  /** ISO time, and as people read it. */
  offeredAt: string;
  offeredAtText: string;
  /**
   * From the move to sources (ADR 0042): the metric it stands in for and that metric's value when
   * Backcast added its sources up, over the days it was read, so the team sees the parts match.
   */
  previous?: { label: string; value: string | null; unit: ValueUnit; days: string };
}

/** A part's label: its option's, or the key itself for one the brand no longer offers. */
export function partLabel(key: string, labels: ReadonlyMap<string, string>): string {
  return labels.get(key) ?? key;
}

/**
 * What a blend's value is in: a sum's parts' unit; a ratio with a multiplier of 100 a percent;
 * an amount over anything else (spend over orders) an amount; any other ratio (revenue over
 * spend) a plain ratio. For showing the value only. The unit the blend was saved with (migration
 * 0088, ADR 0044), when it has one, wins.
 */
export function blendUnit(
  def: BlendDefinition,
  unitOf: (key: string) => ValueUnit,
  stored?: ValueUnit | null,
): ValueUnit {
  if (stored) return stored;
  if (def.kind === "sum") return def.parts[0] ? unitOf(def.parts[0]) : "count";
  if (def.kind === "calculated") return "ratio";
  if (def.multiplier === 100) return "percent";
  const top = def.numerator[0] ? unitOf(def.numerator[0]) : "count";
  const bottom = def.denominator[0] ? unitOf(def.denominator[0]) : "count";
  return top === "currency" && bottom !== "currency" ? "currency" : "ratio";
}

const sumText = (parts: readonly string[], labels: ReadonlyMap<string, string>) =>
  parts.map((p) => partLabel(p, labels)).join(" + ");

/** A definition in words: "A + B", or "(A + B) ÷ C × 100". */
export function formulaText(def: BlendDefinition, labels: ReadonlyMap<string, string>): string {
  if (def.kind === "sum") return sumText(def.parts, labels);
  if (def.kind === "calculated") return stepsText(def.definition, labels);
  const side = (parts: readonly string[]) =>
    parts.length > 1 ? `(${sumText(parts, labels)})` : sumText(parts, labels);
  const times = def.multiplier === 1 ? "" : ` × ${def.multiplier.toLocaleString("en-US")}`;
  return `${side(def.numerator)} ÷ ${side(def.denominator)}${times}`;
}

const OPERATORS = { add: "+", subtract: "−", multiply: "×", divide: "÷" } as const;

/** A calculated blend's steps in words (ADR 0044): "(A + B) ÷ C", a filter as "A (filtered)". */
export function stepsText(node: MetricNode, labels: ReadonlyMap<string, string>): string {
  const inner = (n: MetricNode) =>
    n.kind === "calculated" ? `(${stepsText(n, labels)})` : stepsText(n, labels);
  switch (node.kind) {
    case "metric":
      return partLabel(node.key, labels);
    case "number":
      return node.value.toLocaleString("en-US");
    case "filtered":
      return `${inner(node.of)} (filtered)`;
    case "calculated":
      return `${inner(node.left)} ${OPERATORS[node.op]} ${inner(node.right)}`;
  }
}

const SIDE_WORDS: Record<BlendPartRef["side"], string> = {
  parts: "",
  numerator: " to the numerator",
  denominator: " to the denominator",
};
const FROM_SIDE: Record<BlendPartRef["side"], string> = {
  parts: "",
  numerator: " from the numerator",
  denominator: " from the denominator",
};

const kindWord = (kind: BlendDefinition["kind"]) =>
  kind === "sum" ? "a sum" : kind === "ratio" ? "a ratio" : "calculated steps";

/** One change log entry in words, a line per thing it changed. */
export function changeLines(
  detail: BlendChangeDetail,
  labels: ReadonlyMap<string, string>,
): string[] {
  switch (detail.action) {
    case "created":
      return [
        `Made “${detail.blend.label}” as ${kindWord(detail.blend.definition.kind)}: ${formulaText(detail.blend.definition, labels)}`,
      ];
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
          `Changed “${DIRECTION_LABELS[c.direction.from]}” to “${DIRECTION_LABELS[c.direction.to]}”`,
        );
      }
      if (c.kind) lines.push(`Changed from ${kindWord(c.kind.from)} to ${kindWord(c.kind.to)}`);
      if (c.multiplier && c.multiplier.from !== null && c.multiplier.to !== null) {
        lines.push(`Changed the multiplier from ${c.multiplier.from} to ${c.multiplier.to}`);
      }
      for (const p of c.added ?? []) {
        lines.push(`Added ${partLabel(p.key, labels)}${SIDE_WORDS[p.side]}`);
      }
      for (const p of c.removed ?? []) {
        lines.push(`Removed ${partLabel(p.key, labels)}${FROM_SIDE[p.side]}`);
      }
      if (c.unit) lines.push(`Changed its unit to ${c.unit.to ?? "none"}`);
      if (c.definition) lines.push(`Changed its steps to ${stepsText(c.definition.to, labels)}`);
      return lines;
    }
  }
}

/** Every part key a definition reads, each once. */
export const partKeys = (def: BlendDefinition): string[] => [
  ...new Set(blendParts(def).map((p) => p.key)),
];

/** What the editor holds: both kinds' parts, so switching kind loses nothing until saved. */
export interface BlendDraft {
  label: string;
  key: string;
  direction: BlendDirection;
  kind: BlendDefinition["kind"];
  parts: string[];
  numerator: string[];
  denominator: string[];
  multiplier: number;
}

/** A draft from a saved blend, or a new one. */
export function draftOf(
  blend: Pick<BlendView, "label" | "key" | "direction" | "definition"> | null,
): BlendDraft {
  const def = blend?.definition;
  return {
    label: blend?.label ?? "",
    key: blend?.key ?? "",
    direction: blend?.direction ?? "neutral",
    kind: def?.kind ?? "sum",
    parts: def?.kind === "sum" ? [...def.parts] : [],
    numerator: def?.kind === "ratio" ? [...def.numerator] : [],
    denominator: def?.kind === "ratio" ? [...def.denominator] : [],
    multiplier: def?.kind === "ratio" ? def.multiplier : 1,
  };
}

/** The definition a draft saves: only its kind's parts. */
export function draftDefinition(d: BlendDraft): BlendDefinition {
  return d.kind === "sum"
    ? { kind: "sum", parts: d.parts }
    : {
        kind: "ratio",
        numerator: d.numerator,
        denominator: d.denominator,
        multiplier: d.multiplier,
      };
}

/**
 * What's wrong with a draft, by the control it's about: `label`, `key`, and each side of parts.
 * Whether the parts belong together (a source the metric has, one unit per sum) is the server's
 * check, against the catalog; the editor only offers parts of the side's unit.
 */
export function blendDraftProblems(d: BlendDraft, isNew: boolean): Map<string, string> {
  const problems = new Map<string, string>();
  if (d.label.trim() === "") problems.set("label", "can't be empty");
  else if (d.label.trim().length > 100) problems.set("label", "100 characters at most");
  if (isNew) {
    const key = BlendKey.safeParse(d.key);
    if (d.key === "") problems.set("key", "can't be empty");
    else if (!key.success) problems.set("key", key.error.issues[0]?.message ?? "not a key");
  }
  const sides = d.kind === "sum" ? (["parts"] as const) : (["numerator", "denominator"] as const);
  for (const side of sides) {
    if (d[side].length === 0) problems.set(side, "needs at least one part");
    else if (d[side].length > MAX_BLEND_PARTS) {
      problems.set(side, `${MAX_BLEND_PARTS} parts at most`);
    }
  }
  return problems;
}

/**
 * The parts a side can still take: not already on it, and of the unit its first part has, since
 * a sum adds one unit (amounts with amounts, counts with counts).
 */
export function pickable(options: readonly PartOption[], chosen: readonly string[]): PartOption[] {
  const first = chosen[0];
  const unit = first === undefined ? undefined : options.find((o) => o.key === first)?.unit;
  return options.filter((o) => !chosen.includes(o.key) && (unit === undefined || o.unit === unit));
}
