// Metric keys by shape, on their own so the query and blend schemas can both use them.
import { z } from "zod";

/**
 * A metric's key, by shape: a catalog key, or `custom.` and a sheet column's key (ADR 0015),
 * optionally with the one source it reads after `@` (ADR 0042): a provider (`spend@meta-ads`), or
 * for a custom metric its connection's id. Sourced keys are behind the `sourced_metrics` flag.
 */
export const MetricKey = z
  .string()
  .regex(
    /^(?:[a-z][a-z0-9_]{0,63}|custom\.[\p{Ll}\p{Lo}\p{Lm}\p{N}](?:[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}_]{0,62}[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}])?)(?:@(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/u,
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
