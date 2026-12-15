// Which steps of a funnel can be divided (ADR 0042): a step is a share of the step before only when
// both read the same source. Backcast never divides one source by another (Google Ads clicks, then
// Shopify orders), and only a team's blend combines sources. No imports, so the builder (in the
// browser) and the report view share it.

/**
 * What a funnel step reads: a sourced key's source (after `@`), a blend's own key (a team's blend
 * is never divided by anything else), or null for a bare key, which reads what it always did until
 * the switch refuses it.
 */
function stepSource(key: string): string | null {
  if (key.startsWith("blend.")) return key;
  const at = key.lastIndexOf("@");
  return at < 0 ? null : key.slice(at + 1);
}

/** Whether two neighbouring funnel steps read different sources, so neither is a share of the other. */
export function stepsCrossSources(before: string, key: string): boolean {
  return stepSource(before) !== stepSource(key);
}

/** A funnel's neighbouring steps that read different sources, in order. */
export function funnelCrossings(metrics: readonly string[]): { from: string; to: string }[] {
  return metrics.flatMap((key, i) => {
    const before = metrics[i - 1];
    return before !== undefined && stepsCrossSources(before, key)
      ? [{ from: before, to: key }]
      : [];
  });
}
