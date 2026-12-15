/**
 * Moving existing reports and targets to sources (ADR 0042, Migration): a one-off job per brand
 * rewrites a saved metric that read one source to that source, and offers a blend where it read
 * several, recording every change as made by Backcast. These are the shapes it records them in.
 */
import { z } from "zod";
import { BlendKey } from "./blends.ts";
import { BlendMetricKey, MetricKey } from "./metric-key.ts";
import { QUERY_REVENUE_SCOPES } from "./query.ts";

const Day = z.iso.date();
const Decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
/** A key a target or report reads: sourced, bare, or a blend's. */
const ReadKey = z.union([MetricKey, BlendMetricKey]);
const Sources = z.array(z.string().min(1).max(64)).max(50);

/** The old metric an offer the migration made stands in for, as it was read. */
export const OfferReplaces = z
  .object({ metric: MetricKey, revenue_scope: z.enum(QUERY_REVENUE_SCOPES) })
  .strict();
export type OfferReplaces = z.infer<typeof OfferReplaces>;

/**
 * The old metric's value over the days the job read, as Backcast used to add its sources up, in
 * the brand's reporting currency (or a count): beside the offer, so the team sees the parts match.
 * Null when it had no data then.
 */
export const OfferPrevious = z
  .object({ from: Day, to: Day, value: Decimal.nullable(), currency: z.string().length(3) })
  .strict();
export type OfferPrevious = z.infer<typeof OfferPrevious>;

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

const Count = z.number().int().min(0);

/** What the job did for one brand, kept with the record that it ran. */
export const SourceMigrationSummary = z
  .object({
    /** Reports whose draft or published version it rewrote, the Dashboard included. */
    reports: Count,
    /** Targets it rewrote to one source. */
    targets: Count,
    /** Targets it left unmeasured, waiting for a blend or a source. */
    waiting: Count,
    /** The keys of the blends it offered. */
    offers: z.array(BlendKey).max(200),
    /** Old metrics no source of the brand's answered, taken out of the modules that read them. */
    dropped: z.array(MetricKey).max(200),
  })
  .strict();
export type SourceMigrationSummary = z.infer<typeof SourceMigrationSummary>;
