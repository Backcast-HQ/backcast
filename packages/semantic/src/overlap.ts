/**
 * Attribution overlap (ADR 0016, 0032, 0042): ad platforms credit themselves, so two platforms may
 * each claim the same conversion, lead or sale. A sum of more than one platform's own claims is
 * warned of with `attribution_overlap`, never refused: only a team adds sources together, in a
 * custom metric (ADR 0045), or by linking an effort's campaigns across platforms.
 */
import type { MetricNode } from "@backcast/core";
import { AD_PROVIDERS } from "./bindings.ts";
import { SELF_CREDITED } from "./query.ts";
import { parseSourcedKey } from "./sources.ts";

/**
 * The platform a sourced key credits itself on, when it's a platform's own claim of a conversion,
 * a lead or an attributed sale; null for any other key.
 */
function selfCredited(key: string): string | null {
  const parsed = parseSourcedKey(key);
  if (!parsed) return null;
  const { metric, source } = parsed;
  if (SELF_CREDITED.get(metric)?.has(source)) return source;
  return ["orders", "revenue"].includes(metric) && AD_PROVIDERS.includes(source) ? source : null;
}

/** The platforms whose own claims one of these sums adds up, sorted: two or more overlap. */
export function overlapOf(sums: readonly (readonly string[])[]): string[] {
  const out = new Set<string>();
  for (const parts of sums) {
    const platforms = new Set(parts.flatMap((p) => selfCredited(p) ?? []));
    if (platforms.size > 1) for (const p of platforms) out.add(p);
  }
  return [...out].sort();
}

/** Each run of additions in a custom metric's steps, by the metrics it adds directly. */
export function addedRuns(root: MetricNode): string[][] {
  const out: string[][] = [];
  const added = (node: MetricNode): string[] =>
    node.kind === "metric"
      ? [node.key]
      : node.kind === "calculated" && node.op === "add"
        ? [...added(node.left), ...added(node.right)]
        : [];
  const walk = (node: MetricNode, inAdd: boolean): void => {
    if (node.kind === "calculated") {
      const isAdd = node.op === "add";
      if (isAdd && !inAdd) out.push(added(node));
      walk(node.left, isAdd);
      walk(node.right, isAdd);
    } else if (node.kind === "filtered") walk(node.of, false);
  };
  walk(root, false);
  return out;
}
