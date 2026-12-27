// What the starters read for a brand (ADR 0042): each catalog metric a starter names becomes its
// one source, or a key per source where the brand has several. Never a total Backcast made.
import { listBrandFields, type ScopedTx } from "@backcast/db";
import type { BrandType, StarterContext, StarterSources } from "@backcast/reporting";
import { brandStarterSources, parseSourcedKey, starterSources } from "@backcast/semantic";
import { overviewTiles } from "./overview.ts";

export { brandStarterSources, starterSources };

/**
 * The providers a starter made from them names, read back from its definition: what
 * it was made for, so an unedited Dashboard can be told from an edited one (`dashboard.ts`).
 */
export function sourcesNamed(definition: unknown): StarterSources {
  const providers = new Set<string>();
  const tabs = (definition as { tabs?: { modules?: { metrics?: unknown }[] }[] } | null)?.tabs;
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    for (const m of Array.isArray(tab.modules) ? tab.modules : []) {
      for (const key of Array.isArray(m.metrics) ? m.metrics : []) {
        if (typeof key !== "string") continue;
        const source = parseSourcedKey(key)?.source;
        if (source) providers.add(source);
      }
    }
  }
  return starterSources(providers);
}

/**
 * The keys the Overview's and the monthly report's tiles read for a brand (ADR 0042): each tile's
 * metric as the starters read it, a key per source, never a total Backcast made.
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

/**
 * What the starters are written for, for this brand: its type, its fields and its sources.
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
