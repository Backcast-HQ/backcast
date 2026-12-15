// Metric keys by shape, on their own so the query and blend schemas can both use them.
import { z } from "zod";

/**
 * A metric's key, by shape: a catalog key, or `custom.` and a sheet column's key (ADR 0015),
 * optionally with the one source it reads after `@` (ADR 0042): a provider (`spend@meta-ads`), or
 * for a custom metric its connection's id. Sourced keys are behind the `sourced_metrics` flag. A
 * picked field's metric is `field.` and its name, asked for with its source (ADR 0044).
 */
export const MetricKey = z
  .string()
  .regex(
    /^(?:[a-z][a-z0-9_]{0,63}|field\.[a-z0-9_][a-z0-9_.]{0,63}|custom\.[\p{Ll}\p{Lo}\p{Lm}\p{N}](?:[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}_]{0,62}[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}])?)(?:@(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/u,
    "a metric key",
  );

/** What a blend's key is asked for by (ADR 0042): `blend.total_ad_spend`. */
export const BLEND_KEY_PREFIX = "blend.";

/** A blend's key as a query asks for it: `blend.` and the blend's own key. */
export const BlendMetricKey = z
  .string()
  .regex(/^blend\.[a-z][a-z0-9_]{0,62}$/, "blend. and a blend's key");

/** Whether a key asks for a blend. */
export const isBlendKey = (key: string): boolean => BlendMetricKey.safeParse(key).success;

/** What a custom metric's key is asked for by (ADR 0044, Decision 9): `metric.purchases@ga4`. */
export const CUSTOM_METRIC_KEY_PREFIX = "metric.";

/**
 * A source as a metric key names it after `@` (ADR 0042): a provider (`meta-ads`), or a sheet's or
 * file's connection id.
 */
const SOURCE =
  "(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";

/** One source, as a sourced key names it: `ga4`, `meta-ads`, or a connection's id. */
export const MetricSource = z.string().regex(new RegExp(`^${SOURCE}$`), "a source");

/**
 * A custom metric's key as a query asks for it (ADR 0044, Decision 9): `metric.`, the team's own
 * key and the one source it reads, `metric.purchases@ga4`. The prefix keeps a team's key apart from
 * the catalog's, so a metric Backcast adds later never changes what a team's means. A custom metric
 * that reads more than one source is a blend, asked for as `blend.<key>`.
 */
export const CustomMetricQueryKey = z
  .string()
  .regex(
    new RegExp(`^metric\\.[a-z][a-z0-9_]{0,62}@${SOURCE}$`),
    "metric., a custom metric's key and its source",
  );

/** Whether a key asks for a custom metric (not a sheet's `custom.` column, which is ADR 0015's). */
export const isCustomMetricQueryKey = (key: string): boolean =>
  CustomMetricQueryKey.safeParse(key).success;

/** A custom metric's own key and its source, from its query key; null for any other key. */
export function parseCustomMetricQueryKey(key: string): { key: string; source: string } | null {
  if (!isCustomMetricQueryKey(key)) return null;
  const at = key.lastIndexOf("@");
  return { key: key.slice(CUSTOM_METRIC_KEY_PREFIX.length, at), source: key.slice(at + 1) };
}

/** The query key of a custom metric: `metric.<key>@<source>`. */
export const customMetricQueryKey = (key: string, source: string): string =>
  `${CUSTOM_METRIC_KEY_PREFIX}${key}@${source}`;
