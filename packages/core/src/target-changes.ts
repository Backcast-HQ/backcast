/**
 * A target's change log (ADR 0042, migration 0084): the shapes its entries are stored in. The move
 * to sources that wrote most of them is gone (ADR 0045); the entries it wrote stay readable.
 */
import { z } from "zod";
import { MetricKey } from "./metric-key.ts";

/**
 * A blend's key, as entries written before blends became custom metrics (ADR 0045) name one:
 * `blend.total_ad_spend`. History only: nothing reads a blend now.
 */
const BlendMetricKey = z.string().regex(/^blend\.[a-z][a-z0-9_]{0,62}$/, "blend. and a key");
const BlendKey = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, "a blend's key");

/** A key a target or report reads: sourced, bare, or a blend's. */
const ReadKey = z.union([MetricKey, BlendMetricKey]);
const Sources = z.array(z.string().min(1).max(64)).max(50);

export const TARGET_CHANGE_ACTIONS = ["source", "blend", "waiting", "effort"] as const;
export type TargetChangeAction = (typeof TARGET_CHANGE_ACTIONS)[number];

/**
 * One entry of a target's change log:
 * - `source`: it read one source, and now names it (`spend` to `spend@meta-ads`);
 * - `blend`: it now reads a blend the team accepted (`spend` to `blend.total_ad_spend`);
 * - `waiting`: it added several sources, so it isn't measured until the team accepts the blend
 *   offered (`offer`, its key) or sets it on one source;
 * - `effort`: it reads an effort's links on several sources, the effort's own blend (ADR 0042,
 *   settled answer 4), so it keeps its key.
 */
export const TargetChangeDetail = z.discriminatedUnion("action", [
  z.object({ action: z.literal("source"), from: ReadKey, to: ReadKey }).strict(),
  z.object({ action: z.literal("blend"), from: ReadKey, to: BlendMetricKey }).strict(),
  z
    .object({
      action: z.literal("waiting"),
      metric: MetricKey,
      sources: Sources,
      offer: BlendKey.nullable(),
    })
    .strict(),
  z.object({ action: z.literal("effort"), metric: MetricKey, sources: Sources }).strict(),
]);
export type TargetChangeDetail = z.infer<typeof TargetChangeDetail>;
