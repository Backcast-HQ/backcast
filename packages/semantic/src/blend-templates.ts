/**
 * Ready-made blends (ADR 0042, Decision 5): templates in code, offered to a brand with the parts
 * it actually has, and never applied. An offer is a suggestion until a person accepts it, which
 * makes an ordinary blend of the brand's, marked as from its template. Declining is recorded, and
 * the offer comes back only when the brand gains a source it reads (`offerBlend`'s rules).
 *
 * Behind the `sourced_metrics` flag (BACKCAST_SOURCED_METRICS): the callers check it.
 */
import type {
  BlendDefinition,
  BlendDirection,
  BlendInput,
  BlendOfferOrigin,
  BlendOfferStatus,
} from "@backcast/core";
import { listBlends, offerBlend, type ScopedTx } from "@backcast/db";
import { checkBlend } from "./blends.ts";
import { brandSourcedKeys } from "./sources.ts";

/** The sourced keys a brand has for each metric a template reads, as `brandSourcedKeys` gives them. */
export type BrandSources = ReadonlyMap<string, readonly string[]>;

export interface BlendTemplate {
  /** The template's own key (with hyphens, as report templates' are), kept on what it makes. */
  key: string;
  /** The key of the blend it offers, asked for as `blend.<key>`. */
  blendKey: string;
  label: string;
  direction: BlendDirection;
  /** The catalog metrics it reads parts of. */
  reads: readonly string[];
  /**
   * The catalog metric Backcast used to add up on its own where this blend now stands, once the
   * team accepts it: on a starter's tiles, total ad spend stands for `spend`, MER for whole-store
   * `roas` and cost per order for `cost_per_order` (ADR 0042, Decision 5).
   */
  standsFor: string;
  /**
   * The definition from the parts the brand has, or null when it has too few: a blend is made of
   * more than one source, or it's no blend at all.
   */
  build: (sources: BrandSources) => BlendDefinition | null;
}

/** Every ad platform's spend the brand has, by source. */
const adSpend = (s: BrandSources): string[] => [...(s.get("spend") ?? [])];
/** Shopify's own value of a metric (whole-store revenue or orders), if the brand has Shopify. */
const shopify = (s: BrandSources, metric: string): string | null =>
  (s.get(metric) ?? []).find((key) => key === `${metric}@shopify`) ?? null;

/** The first ready-made blends: the ones that replace today's Overview tiles. */
export const BLEND_TEMPLATES: readonly BlendTemplate[] = [
  {
    key: "total-ad-spend",
    blendKey: "total_ad_spend",
    label: "Total ad spend",
    direction: "neutral",
    reads: ["spend"],
    standsFor: "spend",
    build: (s) => {
      const parts = adSpend(s);
      return parts.length > 1 ? { kind: "sum", parts } : null;
    },
  },
  {
    key: "mer",
    blendKey: "mer",
    label: "Whole-store ROAS (MER)",
    direction: "up",
    reads: ["revenue", "spend"],
    standsFor: "roas",
    build: (s) => {
      const revenue = shopify(s, "revenue");
      const spend = adSpend(s);
      return revenue && spend.length > 0
        ? { kind: "ratio", numerator: [revenue], denominator: spend, multiplier: 1 }
        : null;
    },
  },
  {
    key: "cost-per-order",
    blendKey: "cost_per_order",
    label: "Cost per order",
    direction: "down",
    reads: ["spend", "orders"],
    standsFor: "cost_per_order",
    build: (s) => {
      const orders = shopify(s, "orders");
      const spend = adSpend(s);
      return orders && spend.length > 0
        ? { kind: "ratio", numerator: spend, denominator: [orders], multiplier: 1 }
        : null;
    },
  },
];

/** A template by its key, for saying which one a blend was accepted from. */
export const blendTemplate = (key: string): BlendTemplate | undefined =>
  BLEND_TEMPLATES.find((t) => t.key === key);

/** The ready-made blends a brand with these sources can be offered, each with its template. */
export function readyMadeBlends(
  sources: BrandSources,
): { templateKey: string; blend: BlendInput }[] {
  return BLEND_TEMPLATES.flatMap((t) => {
    const definition = t.build(sources);
    if (!definition) return [];
    const blend = { key: t.blendKey, label: t.label, direction: t.direction, definition };
    return [{ templateKey: t.key, blend }];
  });
}

/**
 * Offers the brand every ready-made blend its sources in reports make, through `offerBlend`, so an
 * open offer takes the parts the brand has now, a declined one stays declined until the brand gains
 * a source it reads, and an accepted one stays. A template whose key the brand already has a blend
 * of (archived ones too) isn't offered. Run it in the brand's workspace when the brand is set up or
 * gains a source (`origin: "setup"`), or from the migration (`"migration"`). Returns each offer's
 * status after, by key.
 */
export async function offerReadyMadeBlends(
  tx: ScopedTx,
  brand: { workspaceId: string; brandId: string; origin: BlendOfferOrigin },
): Promise<Map<string, BlendOfferStatus>> {
  const { workspaceId, brandId, origin } = brand;
  const reads = [...new Set(BLEND_TEMPLATES.flatMap((t) => t.reads))];
  const sources = await brandSourcedKeys(tx, brandId, reads);
  const taken = new Set((await listBlends(tx, brandId, { archived: true })).map((b) => b.key));
  const out = new Map<string, BlendOfferStatus>();
  for (const { templateKey, blend } of readyMadeBlends(sources)) {
    if (taken.has(blend.key)) continue;
    const offer = { workspaceId, brandId, templateKey, origin, blend };
    out.set(blend.key, await offerBlend(tx, offer, checkBlend));
  }
  return out;
}
