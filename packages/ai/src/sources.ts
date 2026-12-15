// What the number check knows about sources (ADR 0042): which source each value in the turn's
// results reads, which values are a team's blend, and how the results name each source and blend.
// Backcast never adds sources together on its own, so an answer can't either: a number made by
// adding two sources (or dividing one source's metric by another's) is flagged, and a blend's
// number is flagged unless the answer calls it the team's blend, by its label, and names the
// sources of its parts.
import type Decimal from "decimal.js";
import type { ComputeOp } from "./compute.ts";

/** A sourced key: `<metric>@<source>`, a provider (`meta-ads`) or a connection's id. */
const SOURCED = /^[a-z][a-z0-9_.]*@[a-z0-9][a-z0-9-]*$/;
/** A blend's key: `blend.<key>`. */
const BLEND = /^blend\.[a-z][a-z0-9_]*$/;

/** Whether a key reads one source, or is a blend. */
export const readsSource = (key: string): boolean => SOURCED.test(key) || BLEND.test(key);

/** A value in the turn's results, with what it reads. */
export interface ReadValue {
  value: Decimal;
  /**
   * The sourced keys it reads (`spend@meta-ads`): one for a sourced key, a blend's parts for a
   * blend. Null where the results don't say (a count of rows, a catalog number).
   */
  reads: ReadonlySet<string> | null;
  /** The blend whose own value it is, if any (`blend.total_ad_spend`). */
  blend: string | null;
  /** Made by adding sources together (or dividing one source by another): never stated. */
  crossing: boolean;
}

export interface BlendFacts {
  /** The team's label, as the results give it. */
  label: string | null;
  /** Its parts, each a sourced key. */
  parts: string[];
}

/** What the results say about blends and sources' names. */
export interface SourceFacts {
  blends: Map<string, BlendFacts>;
  /** A source's name by its key: `meta-ads` is "Meta Ads", a sheet's id its name. */
  names: Map<string, string>;
}

const sourceOf = (key: string) => key.slice(key.lastIndexOf("@") + 1);
const metricOf = (key: string) => key.slice(0, key.lastIndexOf("@"));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A blend definition's parts, as `meta.blends`, `list_metrics` and `target_pacing` give it. */
function partsOf(def: unknown): string[] | null {
  if (!isRecord(def)) return null;
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : [];
  if (def.kind === "sum") return strings(def.parts);
  if (def.kind === "ratio") return [...strings(def.numerator), ...strings(def.denominator)];
  return null;
}

/** Reads every blend and every source's name out of the results. */
export function sourceFacts(results: readonly unknown[]): SourceFacts {
  const facts: SourceFacts = { blends: new Map(), names: new Map() };
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (!isRecord(v)) return;
    const { key, name, label } = v;
    if (typeof key === "string") {
      const parts = BLEND.test(key) ? partsOf(v.definition) : null;
      if (parts) {
        facts.blends.set(key, { label: typeof label === "string" ? label : null, parts });
      } else if (typeof name === "string" && Array.isArray(v.connections)) {
        // A source, as meta.sources and list_metrics give it.
        facts.names.set(key.toLowerCase(), name);
      } else if (SOURCED.test(key) && typeof label === "string" && label.includes(" · ")) {
        // A blend's part named with its source ("Spend · Meta Ads"), when nothing else names it.
        const source = sourceOf(key);
        if (!facts.names.has(source)) {
          facts.names.set(source, label.slice(label.lastIndexOf(" · ") + 3));
        }
      }
    }
    for (const item of Object.values(v)) walk(item);
  };
  for (const r of results) walk(r);
  return facts;
}

/**
 * What a key in the results reads: itself for a sourced key, the parts for a blend (null when the
 * results don't define it).
 */
export function readsOf(key: string, facts: SourceFacts): ReadonlySet<string> | null {
  if (SOURCED.test(key)) return new Set([key]);
  const blend = facts.blends.get(key);
  return blend ? new Set(blend.parts) : null;
}

const intersect = (sets: readonly ReadonlySet<string>[]): Set<string> => {
  const [first, ...rest] = sets;
  return new Set([...(first ?? [])].filter((x) => rest.every((s) => s.has(x))));
};

/**
 * Whether an arithmetic step adds sources together. A sum of values with no source in common
 * does; so does a ratio or share of different metrics from different sources (Shopify's revenue
 * over Meta's spend is a ROAS Backcast never makes). Comparing one metric across sources (Meta's
 * spend as a share of Google's), and changes and differences, don't.
 */
export function crosses(op: ComputeOp, reads: readonly ReadonlySet<string>[]): boolean {
  if (reads.length < 2) return false;
  const sources = intersect(reads.map((r) => new Set([...r].map(sourceOf))));
  if (op === "sum") return sources.size === 0;
  if (op === "ratio" || op === "share") {
    const metrics = intersect(reads.map((r) => new Set([...r].map(metricOf))));
    return sources.size === 0 && metrics.size === 0;
  }
  return false;
}

/**
 * Whether `text` calls a blend the team's blend, by its label, and names the source of each of its
 * parts, as the results name them (or by the source's key).
 */
export function namesBlend(text: string, key: string, facts: SourceFacts): boolean {
  const said = text.toLowerCase();
  if (!said.includes("blend")) return false;
  const blend = facts.blends.get(key);
  if (!blend) return said.includes(key);
  if (blend.label && !said.includes(blend.label.toLowerCase())) return false;
  return [...new Set(blend.parts.map(sourceOf))].every((source) => {
    const name = facts.names.get(source);
    return (
      (name !== undefined && said.includes(name.toLowerCase())) ||
      said.includes(source) ||
      said.includes(source.replaceAll("-", " "))
    );
  });
}
