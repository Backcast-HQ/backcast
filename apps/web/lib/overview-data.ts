import type { QueryResponse } from "@backcast/core";
import { getClient, type ClientSummary, type ScopedTx } from "@backcast/db";
import { runQuery } from "@backcast/semantic";
import {
  chartGranularity,
  OVERVIEW_METRICS,
  rangeDays,
  todayIn,
  type OverviewMetric,
  type OverviewView,
} from "./overview.ts";

export interface OverviewData {
  client: ClientSummary;
  days: { from: string; to: string };
  totals: QueryResponse;
  /** Tiles whose metric has no source in the warehouse yet. */
  unbound: Set<string>;
  /** The charted metric: the chosen tile, or the first with a source. */
  charted: OverviewMetric | undefined;
  series: QueryResponse | null;
  granularity: "day" | "week";
}

/**
 * Everything the Overview shows, read through the semantic layer in the caller's transaction (one
 * workspace, under RLS). Null when the workspace has no such client.
 */
export async function loadOverview(
  tx: ScopedTx,
  clientId: string,
  view: OverviewView,
  now = new Date(),
): Promise<OverviewData | null> {
  const client = await getClient(tx, clientId);
  if (!client) return null;
  const days = rangeDays(view.range, todayIn(client.reportingTimeZone, now));
  const compare = view.compare === "none" ? {} : { compare: view.compare };
  const totals = await runQuery(
    tx,
    {
      client_id: clientId,
      metrics: [...OVERVIEW_METRICS],
      ...days,
      granularity: "total",
      ...compare,
    },
    { now },
  );
  const unbound = new Set(
    totals.meta.warnings.flatMap((w) => (w.code === "unbound_metric" ? [w.metric] : [])),
  );
  const charted =
    view.metric && !unbound.has(view.metric)
      ? view.metric
      : OVERVIEW_METRICS.find((m) => !unbound.has(m));
  const granularity = chartGranularity(days.from, days.to);
  const series = charted
    ? await runQuery(
        tx,
        { client_id: clientId, metrics: [charted], ...days, granularity, ...compare },
        { now },
      )
    : null;
  return { client, days, totals, unbound, charted, series, granularity };
}
