/**
 * Lookups in the semantic layer (ADR 0043, Decisions 3 and 8). A lookup is compiled into an
 * ordinary field definition when the layer reads it, so the evaluator, the preview, references and
 * cycle checks read it like any custom dimension:
 *
 * - entries are grouped by name, each group one `is_one_of` rule over its keys, sorted;
 * - groups are ordered by key count descending, then by name, so the compiled form is the same on
 *   every run;
 * - a key listed twice (ignoring case and spaces) keeps its first entry, as Signal does;
 * - the fallback is the raw value (`{ field }`), a fixed name, or none.
 *
 * A compiled lookup also says its source and dimension (`FieldRules.lookup`): it applies to its
 * own source's rows only, and a row with no value at all is null whatever the fallback.
 */
import { customReads, type FieldOutput, type FieldRule } from "@backcast/core/fields";
import { matchKey, type LookupEntry, type LookupFallback } from "@backcast/core/lookups";
import type { FieldRules, FieldSet } from "./fields.ts";

/** What a lookup compiles from: its dimension and source, its fallback and its entries. */
export interface LookupSpec {
  source: string;
  dimension: string;
  fallback: LookupFallback;
  entries: readonly LookupEntry[];
}

/** A lookup as an ordinary field definition, deterministic for the same entries in any order. */
export function compileLookup(spec: LookupSpec): FieldRules {
  const byName = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const { key, value } of spec.entries) {
    const k = key.trim();
    const match = matchKey(k);
    if (k === "" || seen.has(match)) continue; // the first entry of a key wins
    seen.add(match);
    byName.set(value, [...(byName.get(value) ?? []), k]);
  }
  const groups = [...byName].map(([name, keys]) => ({ name, keys: keys.sort(byText) }));
  groups.sort((a, b) => b.keys.length - a.keys.length || byText(a.name, b.name));
  const rules: FieldRule[] = groups.map(({ name, keys }) => ({
    when: [{ field: spec.dimension, op: "is_one_of", values: keys }],
    then: { value: name },
  }));
  return {
    rules,
    fallback: fallbackOutput(spec.dimension, spec.fallback),
    lookup: { source: spec.source, dimension: spec.dimension },
  };
}

/** Code-point order, the same on every machine and locale. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function fallbackOutput(dimension: string, fallback: LookupFallback): FieldOutput | null {
  switch (fallback.kind) {
    case "raw":
      return { field: dimension };
    case "fixed":
      return { value: fallback.value };
    case "none":
      return null;
  }
}

/**
 * The sources of the lookups a field reads, itself included, through the fields it reads. Empty
 * when it reads none: it applies to every source (ADR 0043, Decision 5). Otherwise it applies to
 * these sources' rows only (Decision 3: "it then applies to the lookup's source only").
 */
export function lookupSourcesOf(fields: FieldSet, key: string): string[] {
  const out = new Set<string>();
  const seen = new Set<string>();
  const visit = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    const def = fields.get(k);
    if (!def) return;
    if (def.lookup) out.add(def.lookup.source);
    for (const read of customReads(def)) visit(read);
  };
  visit(key);
  return [...out].sort();
}

/** Whether a connection is of a lookup's source: its provider, or the connection itself. */
export const isOfSource = (source: string, account: { id: string; provider: string }): boolean =>
  source === account.provider || source.toLowerCase() === `connection:${account.id.toLowerCase()}`;
