// Every source's own fields (ADR 0044): the shapes of a pick as stored, and the keys a picked
// field is asked for by. The keys are composed here; the query API takes them from Stack A step 5.
import { z } from "zod";
import { BUILT_IN_DIMENSIONS } from "./dimensions.ts";

/**
 * The connection config key listing the picks its connector reads. The connector SDK's
 * `PICKS_CONFIG_KEY`, named here too so the database helpers needn't depend on the SDK.
 */
export const PICKS_CONFIG_KEY = "picks";

/** The stream picked fields sync under: the connector SDK's `PICKED_STREAM`, named here too. */
export const PICKED_FIELDS_STREAM = "picked_fields";

/** A pick's status on the Fields page (Decision 11). Every status but `paused` lands. */
export const PICK_STATUSES = ["backfilling", "live", "paused", "missing"] as const;
export type PickStatus = (typeof PICK_STATUSES)[number];

/** How often a pick that doesn't fit the connection's budget refreshes, in hours (Decision 6). */
export const PICK_CADENCE_HOURS = [2, 4, 6, 12, 24] as const;

/** What a picked metric's key starts with (Decision 8). */
export const PICKED_METRIC_PREFIX = "field.";

const NAME = "[a-z0-9_][a-z0-9_.]{0,63}";
const SOURCE = "[a-z][a-z0-9-]{0,62}[a-z0-9]";

/** The built-in dimensions' namespaces (`web`, `order`): a provider's never shares one. */
const BUILT_IN_PREFIXES = new Set(BUILT_IN_DIMENSIONS.map((d) => d.split(".")[0]));

/** A provider as a dimension key's first part: `google-ads` is `google_ads`. */
export function providerKeyPart(provider: string): string {
  return provider.replace(/-/g, "_");
}

/**
 * A picked dimension's key: its provider, then its name in snake case (the connector SDK's
 * `fieldKeyName`), such as `ga4.custom_event.form_id`. It names its source, so it reads that
 * source's rows only.
 */
export function pickedDimensionKey(provider: string, name: string): string {
  return `${providerKeyPart(provider)}.${name}`;
}

/** A picked metric's key: `field.`, its name, and its one source, `field.all_conversions_value@google-ads`. */
export function pickedMetricKey(name: string, provider: string): string {
  return `${PICKED_METRIC_PREFIX}${name}@${provider}`;
}

/** A picked dimension's key, by shape: `<provider>.<name>`, outside the built-in namespaces. */
export const PickedDimensionKey = z
  .string()
  .regex(new RegExp(`^[a-z][a-z0-9_]{0,39}\\.${NAME}$`), "<provider>.<field>")
  .refine(
    (key) => !BUILT_IN_PREFIXES.has(key.split(".")[0] ?? ""),
    "a built-in dimension's namespace",
  );

/** Whether a dimension key is a picked dimension's, by shape (ADR 0044, Decision 8). */
export function isPickedDimensionKey(key: string): boolean {
  return PickedDimensionKey.safeParse(key).success;
}

/** A picked metric's key, by shape: `field.<name>@<source>`. */
export const PickedMetricKey = z
  .string()
  .regex(new RegExp(`^field\\.${NAME}@${SOURCE}$`), "field.<field>@<source>");

/** One field of a pick, as the platform last gave it, with its Backcast key. */
export const FieldPickField = z
  .object({
    id: z.string().min(1).max(500),
    kind: z.enum(["dimension", "metric"]),
    family: z.string().min(1).max(100),
    label: z.string().max(500),
    type: z.enum(["count", "number", "amount", "duration", "distance", "percent"]).optional(),
    unit: z.string().max(40).optional(),
    aggregation: z.enum(["sum", "distinct", "ratio"]).optional(),
    key: z.union([PickedDimensionKey, PickedMetricKey]),
  })
  .strict()
  .refine((f) => (f.kind === "metric") === PickedMetricKey.safeParse(f.key).success, {
    message: "a metric's key is field.<field>@<source>, a dimension's <provider>.<field>",
  });
export type FieldPickField = z.infer<typeof FieldPickField>;

/**
 * A dimension pick's family metrics: each standard metric its family lands with the pick, by the
 * Backcast catalog key it lands as in the connector's standard stream, to the platform id its long
 * rows carry (`{ event_count: "eventCount" }`). A query reads a standard metric grouped by the
 * pick's dimension through it.
 */
export const PickFamilyMetrics = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "a catalog key"),
  z.string().min(1).max(500),
);
export type PickFamilyMetrics = z.infer<typeof PickFamilyMetrics>;

/** A pick's fields: one metric, or one to four dimensions of one family (ADR 0044, Decision 3). */
export const FieldPickFields = z
  .array(FieldPickField)
  .min(1)
  .max(4)
  .refine((fs) => fs.every((f) => f.family === fs[0]?.family), "one family")
  .refine((fs) => fs.length === 1 || fs.every((f) => f.kind === "dimension"), "a metric alone")
  .refine((fs) => new Set(fs.map((f) => f.id)).size === fs.length, "each field once")
  .refine((fs) => fs.every((f) => f.aggregation !== "ratio"), "never a rate");
export type FieldPickFields = z.infer<typeof FieldPickFields>;
