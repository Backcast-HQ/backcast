// The Fields page's blends (ADR 0042, Decision 4), in words. No server code: the cards and the
// editor run these in the browser. A blend is the team's own total of sources, so everything here
// says what it's made of: each part by its metric and source, and every change in its log.
import {
  blendParts,
  type BlendChangeDetail,
  type BlendDefinition,
  type BlendDirection,
  type BlendPartRef,
} from "@backcast/core/blends";
import type { ValueUnit } from "@backcast/ui";

export const DIRECTION_LABELS: Record<BlendDirection, string> = {
  up: "Up is good",
  down: "Down is good",
  neutral: "Neither",
};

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
  /** The ready-made blend it was accepted from, if any. */
  templateKey: string | null;
  madeBy: string | null;
  madeAt: string;
  madeAtText: string;
  changedBy: string | null;
  changedAt: string;
  changedAtText: string;
  /** Why its value may count something twice, or can't be worked out, in words. */
  notes: string[];
  changes: ChangeView[];
}

/** A part's label: its option's, or the key itself for one the brand no longer offers. */
export function partLabel(key: string, labels: ReadonlyMap<string, string>): string {
  return labels.get(key) ?? key;
}

/**
 * What a blend's value is in: a sum's parts' unit; a ratio with a multiplier of 100 a percent;
 * an amount over anything else (spend over orders) an amount; any other ratio (revenue over
 * spend) a plain ratio. For showing the value only.
 */
export function blendUnit(def: BlendDefinition, unitOf: (key: string) => ValueUnit): ValueUnit {
  if (def.kind === "sum") return def.parts[0] ? unitOf(def.parts[0]) : "count";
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
  const side = (parts: readonly string[]) =>
    parts.length > 1 ? `(${sumText(parts, labels)})` : sumText(parts, labels);
  const times = def.multiplier === 1 ? "" : ` × ${def.multiplier.toLocaleString("en-US")}`;
  return `${side(def.numerator)} ÷ ${side(def.denominator)}${times}`;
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

const kindWord = (kind: BlendDefinition["kind"]) => (kind === "sum" ? "a sum" : "a ratio");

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
      return lines;
    }
  }
}

/** Every part key a definition reads, each once. */
export const partKeys = (def: BlendDefinition): string[] => [
  ...new Set(blendParts(def).map((p) => p.key)),
];
