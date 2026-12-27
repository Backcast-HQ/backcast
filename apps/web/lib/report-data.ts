// Everything a brand's monthly report shows, read through the semantic layer and the goals helpers
// in the caller's transaction (one workspace, under RLS).
import type { QueryResponse } from "@backcast/core";
import { getBrand, type BrandSummary, type ScopedTx } from "@backcast/db";
import type { EngagementSummary, TargetSummary } from "@backcast/goals";
import {
  loadRunningTargets,
  runQuery,
  type MetricNames,
  type ProgressView,
  type RunningTargets,
} from "@backcast/semantic";
import { todayIn } from "./overview.ts";
import { monthLastYear, monthSpan, previousMonth, type ReportView } from "./report.ts";
import { brandTiles } from "./starter-sources.ts";

export { loadRunningTargets, type RunningTargets };

export interface ReportData {
  brand: BrandSummary;
  today: string;
  span: { from: string; to: string };
  /** The tiles' keys for the brand's sources (ADR 0042). */
  tiles: readonly string[];
  month: QueryResponse;
  previous: QueryResponse;
  lastYear: QueryResponse;
  /** Whether each comparison month has synced through its last day; if not, it isn't compared. */
  previousComplete: boolean;
  lastYearComplete: boolean;
  /** Tiles whose metric has no source yet. */
  unbound: Set<string>;
  /** The first tile with a source, by day. */
  charted: string | undefined;
  series: QueryResponse | null;
  /** The engagements that ran during the month, each with its targets and their progress. */
  engagements: {
    engagement: EngagementSummary;
    targets: TargetSummary[];
  }[];
  progress: Map<string, ProgressView>;
  /** Names of the custom metrics and sheets' columns the targets read (ADR 0042). */
  names: MetricNames;
}

/**
 * A brand's report for one complete month. Targets come as the chosen reader sees them: shared
 * only unless the view asks for internal ones too (ADR 0011). Null when there's no such brand.
 */
export async function loadReport(
  tx: ScopedTx,
  brandId: string,
  view: ReportView,
  now: Date,
): Promise<ReportData | null> {
  const brand = await getBrand(tx, brandId);
  if (!brand) return null;
  const today = todayIn(brand.reportingTimeZone, now);
  const span = monthSpan(view.month);
  const tiles = await brandTiles(tx, brand);
  const reader = view.internal ? "internal" : "shared";
  const totals = (s: { from: string; to: string }) =>
    runQuery(
      tx,
      { brand_id: brandId, metrics: [...tiles], ...s, granularity: "total" },
      { now, reader },
    );
  const month = await totals(span);
  const previousSpan = monthSpan(previousMonth(view.month));
  const lastYearSpan = monthSpan(monthLastYear(view.month));
  const previous = await totals(previousSpan);
  const lastYear = await totals(lastYearSpan);
  const unbound = new Set(
    month.meta.warnings.flatMap((w) => (w.code === "unbound_metric" ? [w.metric] : [])),
  );
  const charted = tiles.find((m) => !unbound.has(m));
  const series = charted
    ? await runQuery(
        tx,
        { brand_id: brandId, metrics: [charted], ...span, granularity: "day" },
        { now, reader },
      )
    : null;

  const { engagements, progress, names } = await loadRunningTargets(tx, brandId, span, {
    reader,
    today,
    now,
  });
  return {
    brand,
    today,
    span,
    tiles,
    month,
    previous,
    lastYear,
    previousComplete: previous.meta.complete_through >= previousSpan.to,
    lastYearComplete: lastYear.meta.complete_through >= lastYearSpan.to,
    unbound,
    charted,
    series,
    engagements,
    progress,
    names,
  };
}
