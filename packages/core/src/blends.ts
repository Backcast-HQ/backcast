/**
 * Blends (ADR 0042, Decision 4 and 5): the only way two sources' numbers become one. A team names
 * a blend and builds it from sourced inputs (`spend@meta-ads`); Backcast never adds sources on its
 * own. These are the shapes a blend, its change log and a ready-made blend offer are stored and
 * returned in. Whether each part is a catalog input with that source, and whether a sum's parts
 * share a unit, needs the catalog, so the semantic layer checks that before a blend is saved.
 */
import { z } from "zod";
import {
  CustomMetricDefinition,
  CustomMetricUnit,
  MetricNode,
  MetricRef,
  metricRefs,
  sameTree,
} from "./custom-metrics.ts";
import { MetricKey } from "./metric-key.ts";

export const BLEND_KINDS = ["sum", "ratio", "calculated"] as const;
export type BlendKind = (typeof BLEND_KINDS)[number];

/** Which way is good news, as targets and views choose theirs. */
export const BLEND_DIRECTIONS = ["up", "down", "neutral"] as const;
export const BlendDirection = z.enum(BLEND_DIRECTIONS);
export type BlendDirection = z.infer<typeof BlendDirection>;

/** The most parts a sum, or each side of a ratio, may have. */
export const MAX_BLEND_PARTS = 20;

/** A blend's key, without the `blend.` it's asked for by: the same grammar as a custom field's. */
export const BlendKey = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,62}$/,
    "lowercase letters, numbers and underscores, starting with a letter",
  );

/** A part: one metric from one source, `<metric>@<source>`, such as `spend@meta-ads`. */
export const BlendPart = MetricKey.refine(
  (k) => k.includes("@"),
  "a metric with its source, such as spend@meta-ads",
);

const Parts = z
  .array(BlendPart)
  .min(1, "needs at least one part")
  .max(MAX_BLEND_PARTS)
  .refine((p) => new Set(p).size === p.length, "each part once");

/**
 * What a blend adds up. A sum adds its parts. A ratio is the sum of its numerator parts over the
 * sum of its denominator parts, times the multiplier (100 for a percentage, 1000 per thousand),
 * taken over the period: a ratio of sums, never an average of ratios. A calculated blend (ADR 0044,
 * Decision 9) is a custom metric's tree of filtered and calculated steps that reads more than one
 * source, over any metric: a rate, a blend, a picked field or a custom metric. Its parts are the
 * metrics its own steps read.
 */
export const BlendDefinition = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sum"), parts: Parts }).strict(),
  z
    .object({
      kind: z.literal("ratio"),
      numerator: Parts,
      denominator: Parts,
      multiplier: z.number().positive().max(1_000_000),
    })
    .strict(),
  z.object({ kind: z.literal("calculated"), definition: CustomMetricDefinition }).strict(),
]);
export type BlendDefinition = z.infer<typeof BlendDefinition>;

/** What a team sets on a blend: everything but its key, which stays once made. */
export const BlendEdit = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    direction: BlendDirection,
    /**
     * What its value is in (ADR 0044): a calculated blend's product or quotient is the team's to
     * choose. Left out, the semantic layer's check works it out from the definition where it can.
     */
    unit: CustomMetricUnit.optional(),
    definition: BlendDefinition,
  })
  .strict();
export type BlendEdit = z.infer<typeof BlendEdit>;

/** A new blend: its key, and what an edit sets. */
export const BlendInput = BlendEdit.extend({ key: BlendKey }).strict();
export type BlendInput = z.infer<typeof BlendInput>;

/** Where a part sits in its blend. */
export const BLEND_SIDES = ["parts", "numerator", "denominator"] as const;
export const BlendPartRef = z.object({ side: z.enum(BLEND_SIDES), key: MetricRef }).strict();
export type BlendPartRef = z.infer<typeof BlendPartRef>;

const changed = <T extends z.ZodType>(t: T) => z.object({ from: t, to: t }).strict();

/** What one edit changed. Only what changed is there. */
export const BlendEditDetail = z
  .object({
    label: changed(z.string()).optional(),
    direction: changed(BlendDirection).optional(),
    unit: changed(CustomMetricUnit.nullable()).optional(),
    kind: changed(z.enum(BLEND_KINDS)).optional(),
    multiplier: changed(z.number().nullable()).optional(),
    added: z.array(BlendPartRef).optional(),
    removed: z.array(BlendPartRef).optional(),
    /** A calculated blend's steps, whole, before and after. */
    definition: changed(MetricNode).optional(),
  })
  .strict();
export type BlendEditDetail = z.infer<typeof BlendEditDetail>;

export const BLEND_CHANGE_ACTIONS = ["created", "edited", "archived", "restored"] as const;
export type BlendChangeAction = (typeof BLEND_CHANGE_ACTIONS)[number];

/**
 * One entry in a blend's change log, as stored: `created` keeps the blend as it was made, `edited`
 * what changed, and `archived` and `restored` nothing more.
 */
export const BlendChangeDetail = z.discriminatedUnion("action", [
  z.object({ action: z.literal("created"), blend: BlendEdit }).strict(),
  z.object({ action: z.literal("edited"), changes: BlendEditDetail }).strict(),
  z.object({ action: z.literal("archived") }).strict(),
  z.object({ action: z.literal("restored") }).strict(),
]);
export type BlendChangeDetail = z.infer<typeof BlendChangeDetail>;

const Id = z.guid();
const Instant = z.iso.datetime({ offset: true });

/** A blend, as the API and the Fields page read it. */
export const Blend = z
  .object({
    id: Id,
    /** Null for a workspace template, which brands copy. */
    brand_id: Id.nullable(),
    key: BlendKey,
    label: z.string(),
    direction: BlendDirection,
    /** What its value is in; null only on a sum or ratio saved before blends had one. */
    unit: CustomMetricUnit.nullable(),
    definition: BlendDefinition,
    /** The ready-made blend it was accepted from, if any. */
    template_key: z.string().nullable(),
    archived_at: Instant.nullable(),
    created_by: Id.nullable(),
    created_at: Instant,
    updated_by: Id.nullable(),
    updated_at: Instant,
  })
  .strict();
export type Blend = z.infer<typeof Blend>;

/** One entry of a blend's change log, as read. */
export const BlendChange = z
  .object({ id: Id, changed_by: Id.nullable(), changed_at: Instant, detail: BlendChangeDetail })
  .strict();
export type BlendChange = z.infer<typeof BlendChange>;

export const BLEND_OFFER_STATUSES = ["open", "accepted", "declined"] as const;
export type BlendOfferStatus = (typeof BLEND_OFFER_STATUSES)[number];

/** Why a blend was offered: at brand setup, or by the migration of ADR 0042. */
export const BLEND_OFFER_ORIGINS = ["setup", "migration"] as const;
export type BlendOfferOrigin = (typeof BLEND_OFFER_ORIGINS)[number];

/** A ready-made template's key, such as `total-ad-spend`. */
export const BlendTemplateKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "a template key");

/**
 * A blend Backcast offers a brand, with the parts the brand has, off until a person accepts it.
 * Accepting makes an ordinary blend of the brand; declining is kept, so the offer isn't made again
 * unless the brand gains a source it reads.
 */
export const BlendOffer = z
  .object({
    id: Id,
    brand_id: Id,
    /** The template it comes from; null for one the migration built from an old metric's parts. */
    template_key: BlendTemplateKey.nullable(),
    origin: z.enum(BLEND_OFFER_ORIGINS),
    blend: BlendInput,
    status: z.enum(BLEND_OFFER_STATUSES),
    offered_at: Instant,
    decided_by: Id.nullable(),
    decided_at: Instant.nullable(),
    /** The blend accepting made, while it exists. */
    blend_id: Id.nullable(),
  })
  .strict();
export type BlendOffer = z.infer<typeof BlendOffer>;

/** Every part of a definition, with its side, in order. */
export function blendParts(def: BlendDefinition): BlendPartRef[] {
  if (def.kind === "sum") return def.parts.map((key) => ({ side: "parts", key }));
  if (def.kind === "calculated") {
    return metricRefs(def.definition).map((key) => ({ side: "parts" as const, key }));
  }
  return [
    ...def.numerator.map((key) => ({ side: "numerator" as const, key })),
    ...def.denominator.map((key) => ({ side: "denominator" as const, key })),
  ];
}

/**
 * The sources a definition's parts name, each once, sorted: the part after `@`. A calculated
 * blend's part that is another blend names none here; the semantic layer reads its sources.
 */
export function blendSources(def: BlendDefinition): string[] {
  const sources = blendParts(def).flatMap((p) =>
    p.key.includes("@") ? [p.key.slice(p.key.lastIndexOf("@") + 1)] : [],
  );
  return [...new Set(sources)].sort();
}

/** What an edit changed, for the change log. Null when it changed nothing. */
export function diffBlend(before: BlendEdit, after: BlendEdit): BlendEditDetail | null {
  const changes: BlendEditDetail = {};
  if (before.label !== after.label) changes.label = { from: before.label, to: after.label };
  if (before.direction !== after.direction) {
    changes.direction = { from: before.direction, to: after.direction };
  }
  if ((before.unit ?? null) !== (after.unit ?? null)) {
    changes.unit = { from: before.unit ?? null, to: after.unit ?? null };
  }
  const [b, a] = [before.definition, after.definition];
  if (b.kind !== a.kind) changes.kind = { from: b.kind, to: a.kind };
  const multiplier = (d: BlendDefinition) => (d.kind === "ratio" ? d.multiplier : null);
  if (multiplier(b) !== multiplier(a)) {
    changes.multiplier = { from: multiplier(b), to: multiplier(a) };
  }
  if (b.kind === "calculated" && a.kind === "calculated" && !sameTree(b.definition, a.definition)) {
    changes.definition = { from: b.definition, to: a.definition };
  }
  const id = (p: BlendPartRef) => `${p.side} ${p.key}`;
  const was = new Set(blendParts(b).map(id));
  const is = new Set(blendParts(a).map(id));
  const added = blendParts(a).filter((p) => !was.has(id(p)));
  const removed = blendParts(b).filter((p) => !is.has(id(p)));
  if (added.length > 0) changes.added = added;
  if (removed.length > 0) changes.removed = removed;
  return Object.keys(changes).length > 0 ? changes : null;
}
