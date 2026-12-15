import type { QueryResponse } from "@backcast/core";
import { getBrand, type BrandSummary, type ScopedTx } from "@backcast/db";
import { runQuery } from "@backcast/semantic";
import { chartGranularity, rangeDays, todayIn, type OverviewView } from "./overview.ts";
import { brandTiles, tileFor } from "./starter-sources.ts";

export interface OverviewData {
  brand: BrandSummary;
  days: { from: string; to: string };
  /** The tiles for the brand's kind of business, in order, by the brand's sources (ADR 0042). */
  tiles: readonly string[];
  totals: QueryResponse;
  /** Tiles whose metric has no source in the warehouse yet. */
  unbound: Set<string>;
  /** The charted metric: the chosen tile, or the first with a source. */
  charted: string | undefined;
  series: QueryResponse | null;
  granularity: "day" | "week";
}

/**
 * Everything the Overview shows, read through the semantic layer in the caller's transaction (one
 * workspace, under RLS). Null when the workspace has no such brand.
 */
export async function loadOverview(
  tx: ScopedTx,
  brandId: string,
  view: OverviewView,
  now = new Date(),
): Promise<OverviewData | null> {
  const brand = await getBrand(tx, brandId);
  if (!brand) return null;
  const tiles = await brandTiles(tx, brand);
  const days = rangeDays(view.range, todayIn(brand.reportingTimeZone, now));
  const compare = view.compare === "none" ? {} : { compare: view.compare };
  const totals = await runQuery(
    tx,
    {
      brand_id: brandId,
      metrics: [...tiles],
      ...days,
      granularity: "total",
      ...compare,
    },
    { now },
  );
  const unbound = new Set(
    totals.meta.warnings.flatMap((w) => (w.code === "unbound_metric" ? [w.metric] : [])),
  );
  const chosen = tileFor(tiles, view.metric);
  const charted = chosen && !unbound.has(chosen) ? chosen : tiles.find((m) => !unbound.has(m));
  const granularity = chartGranularity(days.from, days.to);
  const series = charted
    ? await runQuery(
        tx,
        { brand_id: brandId, metrics: [charted], ...days, granularity, ...compare },
        { now },
      )
    : null;
  return { brand, days, tiles, totals, unbound, charted, series, granularity };
}
