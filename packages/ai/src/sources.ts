// What the number check knows about sources (ADR 0042): which source each value in the turn's
// results reads. Backcast never adds sources together on its own, so an answer can't either: a
// number made by adding two sources (or dividing one source's metric by another's) is flagged. A
// team's custom metric may read several sources (ADR 0045): its value is the team's, stated as it
// comes.
import type Decimal from "decimal.js";
import type { ComputeOp } from "./compute.ts";

/** A sourced key: `<metric>@<source>`, a provider (`meta-ads`) or a connection's id. */
const SOURCED = /^[a-z][a-z0-9_.]*@[a-z0-9][a-z0-9-]*$/;
/** A custom metric across sources: `metric.<key>`, which names no one source (ADR 0045). */
const ACROSS = /^metric\.[a-z][a-z0-9_]*$/;

/** Whether a key reads one source, or is a team's custom metric across sources. */
export const readsSource = (key: string): boolean => SOURCED.test(key) || ACROSS.test(key);

/** A value in the turn's results, with what it reads. */
export interface ReadValue {
  value: Decimal;
  /**
   * The sourced key it reads (`spend@meta-ads`). Null where the results don't say (a count of
   * rows, a catalog number, a team's custom metric across sources).
   */
  reads: ReadonlySet<string> | null;
  /** Made by adding sources together (or dividing one source by another): never stated. */
  crossing: boolean;
}

const sourceOf = (key: string) => key.slice(key.lastIndexOf("@") + 1);
const metricOf = (key: string) => key.slice(0, key.lastIndexOf("@"));

/** What a key in the results reads: itself for a sourced key, null otherwise. */
export function readsOf(key: string): ReadonlySet<string> | null {
  return SOURCED.test(key) ? new Set([key]) : null;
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
