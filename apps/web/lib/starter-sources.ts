// What the starters read for a brand (ADR 0042): with sourced metrics on, each catalog metric a
// starter names becomes its one source, a key per source where the brand has several, or the
// team's blend where it accepted the ready-made one that stands for it. Never a total Backcast made.
import { BLEND_KEY_PREFIX, isBlendKey } from "@backcast/core";
import { listBlends, listBrandConnections, listBrandFields, type ScopedTx } from "@backcast/db";
import type { BrandType, StarterContext, StarterSources } from "@backcast/reporting";
import { BLEND_TEMPLATES, bareKeyReads, metricSources, parseSourcedKey } from "@backcast/semantic";
import { providerName } from "./connections.ts";
import { overviewTiles } from "./overview.ts";

/**
 * Starter metrics for a brand with these providers in reports and these blends (their keys,
 * without `blend.`). A metric reads its sources as the bare key did: one is rewritten to that
 * source, several become a key each, and a total no one source answers (whole-store ROAS, cost
 * per order, cost per lead) is left out, for the brand is offered it as a blend instead. A metric
 * the brand has no source of keeps its tile only where one source alone answers it. A ready-made
 * blend the team accepted stands for the metric it replaces.
 */
export function starterSources(
  providers: ReadonlySet<string>,
  blends: ReadonlySet<string>,
): StarterSources {
  return {
    keys: (metric) => {
      const ready = BLEND_TEMPLATES.find((t) => t.standsFor === metric);
      if (ready && blends.has(ready.blendKey)) return [`${BLEND_KEY_PREFIX}${ready.blendKey}`];
      const has = metricSources(metric) ?? [];
      const read = bareKeyReads(metric, providers);
      if (read.length > 0) {
        return read.every((p) => has.includes(p)) ? read.map((p) => `${metric}@${p}`) : [];
      }
      // A metric the brand has no source of yet, which only one source could ever answer
      // (revenue from Shopify, leads from GA4), keeps its tile, saying it has no source yet.
      const only = bareKeyReads(metric, new Set(has));
      return only.length === 1 && only[0] !== undefined ? [`${metric}@${only[0]}`] : [];
    },
    name: providerName,
  };
}

/**
 * The providers and blends a starter made from them names, read back from its definition: what
 * it was made for, so an unedited Dashboard can be told from an edited one (`dashboard.ts`).
 */
export function sourcesNamed(definition: unknown): StarterSources {
  const providers = new Set<string>();
  const blends = new Set<string>();
  const tabs = (definition as { tabs?: { modules?: { metrics?: unknown }[] }[] } | null)?.tabs;
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    for (const m of Array.isArray(tab.modules) ? tab.modules : []) {
      for (const key of Array.isArray(m.metrics) ? m.metrics : []) {
        if (typeof key !== "string") continue;
        if (isBlendKey(key)) blends.add(key.slice(BLEND_KEY_PREFIX.length));
        const source = parseSourcedKey(key)?.source;
        if (source) providers.add(source);
      }
    }
  }
  return starterSources(providers, blends);
}

/**
 * The keys the Overview's and the monthly report's tiles read for a brand (ADR 0042): each tile's
 * metric as the starters read it, a key per source, or the team's blend that stands for it, never
 * a total Backcast made.
 */
export async function brandTiles(
  tx: ScopedTx,
  brand: { id: string; businessType: BrandType },
): Promise<string[]> {
  const sources = await brandStarterSources(tx, brand.id);
  return [...new Set(overviewTiles(brand.businessType).flatMap((m) => sources.keys(m)))];
}

/** The tile a saved choice of the Overview's bare tile names now: its first key. */
export const tileFor = (tiles: readonly string[], metric: string | null | undefined) =>
  metric ? tiles.find((t) => t === metric || t.startsWith(`${metric}@`)) : undefined;

/** The brand's sources in reports and its blends, as the starters read them now. */
export async function brandStarterSources(tx: ScopedTx, brandId: string): Promise<StarterSources> {
  const connections = await listBrandConnections(tx, brandId);
  const providers = new Set(connections.filter((c) => c.inReports).map((c) => c.provider));
  const blends = new Set((await listBlends(tx, brandId)).map((b) => b.key));
  return starterSources(providers, blends);
}

/**
 * What the starters are written for, for this brand: its type, its fields, its sources and its
 * blends.
 */
export async function starterContext(
  tx: ScopedTx,
  brand: { id: string; businessType: BrandType },
): Promise<StarterContext> {
  const fields = await listBrandFields(tx, brand.id);
  return {
    brandType: brand.businessType,
    dimensions: fields.map((f) => f.key),
    sources: await brandStarterSources(tx, brand.id),
  };
}
