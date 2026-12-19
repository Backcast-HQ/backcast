/**
 * Attribution overlap (ADR 0016, 0032, 0042): ad platforms credit themselves, so two platforms may
 * each claim the same conversion, lead or sale. A sum of more than one platform's own claims is
 * warned of with `attribution_overlap`, never refused: only a team adds sources together, in a
 * custom metric (ADR 0045), or by linking an effort's campaigns across platforms. A source's own
 * revenue for orders the store already counts (Recharge's, ADR 0048) added to the store's is
 * warned of the same way, with `same_orders_overlap`.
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

/**
 * Revenue a source reports for orders the store's own revenue already holds (ADR 0048): every
 * Recharge charge that takes money is also a Shopify order. Keyed by the sourced key, with the
 * store keys it repeats.
 */
const SAME_ORDERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["subscription_revenue@recharge", ["revenue@shopify", "gross_sales@shopify"]],
]);

/**
 * The sources one of these sums counts the same orders' money twice from, sorted (ADR 0048):
 * a source's own revenue added to the store revenue that already holds it. Empty when none does.
 * Warned of with `same_orders_overlap`, never refused (ADR 0045).
 */
export function sameOrdersOf(sums: readonly (readonly string[])[]): string[] {
  const out = new Set<string>();
  for (const parts of sums) {
    for (const [key, store] of SAME_ORDERS) {
      const repeated = store.find((s) => parts.includes(s));
      if (!parts.includes(key) || repeated === undefined) continue;
      for (const k of [key, repeated]) out.add(parseSourcedKey(k)?.source ?? k);
    }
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
