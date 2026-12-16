// The metrics the report builder offers a brand, read in the caller's transaction (one workspace,
// under RLS). Every metric is offered with its one source (ADR 0042), by source, then the brand's
// own custom metrics: nothing offered adds two sources together unless the team built it so.
import { listCustomMetrics, type ScopedTx } from "@backcast/db";
import {
  brandPickedMetrics,
  brandSourcedKeys,
  customMetricSources,
  LISTED_METRICS,
  parseSourcedKey,
} from "@backcast/semantic";
import type { MetricOption } from "../components/reports/module-editor.tsx";
import { providerName } from "./connections.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The group the picker lists a team's custom metrics under (ADR 0044), after every source. */
export const CUSTOM_METRICS_GROUP = "Custom metrics";

/**
 * The metrics a brand's reports can pick: each catalog metric on each source the brand has in
 * reports, grouped by source, with the fields its connections picked (ADR 0044) under theirs, then
 * each sheet's or file's columns as their own source, then the brand's custom metrics that aren't
 * archived.
 */
export async function reportMetricOptions(tx: ScopedTx, brandId: string): Promise<MetricOption[]> {
  const custom = await customMetricSources(tx, brandId);
  const sourced = await brandSourcedKeys(
    tx,
    brandId,
    LISTED_METRICS.map((m) => m.key),
  );
  const bySource = new Map<string, MetricOption[]>();
  for (const m of LISTED_METRICS) {
    for (const key of sourced.get(m.key) ?? []) {
      const source = providerName(parseSourcedKey(key)?.source ?? "");
      const list = bySource.get(source) ?? [];
      list.push({
        key,
        label: `${m.label} · ${source}`,
        custom: false,
        unit: m.unit,
        group: source,
      });
      bySource.set(source, list);
    }
  }
  // The fields the brand's connections picked (ADR 0044), each under its one source, after the
  // source's standard metrics: "Quote value · Google Analytics 4".
  for (const p of await brandPickedMetrics(tx, brandId)) {
    const source = providerName(p.source);
    const list = bySource.get(source) ?? [];
    list.push({
      key: p.key,
      label: `${p.label} · ${source}`,
      custom: false,
      unit: p.unit,
      group: source,
    });
    bySource.set(source, list);
  }
  const sheets: MetricOption[] = custom.flatMap((c) =>
    c.connections
      .filter((conn) => conn.inReports)
      .map((conn) => ({
        key: `${c.metric}@${conn.id}`,
        label: `${conn.header} · ${conn.name}`,
        custom: true,
        unit: "count" as const,
        group: conn.name,
      })),
  );
  // A team's custom metrics (ADR 0044): each with its one source, as listed, or by its own name
  // when it reads several (ADR 0045).
  const own: MetricOption[] = (await listCustomMetrics(tx, brandId)).map((m) => {
    const source =
      m.source === null
        ? null
        : UUID.test(m.source)
          ? (custom.flatMap((c) => c.connections).find((c) => c.id === m.source)?.name ?? m.source)
          : providerName(m.source);
    return {
      key: m.queryKey,
      label: source === null ? m.label : `${m.label} · ${source}`,
      custom: false,
      unit: m.unit,
      group: CUSTOM_METRICS_GROUP,
    };
  });
  const groups = [...bySource].sort(([a], [b]) => a.localeCompare(b));
  return [...groups.flatMap(([, list]) => list), ...sheets, ...own];
}
