// The metrics the report builder offers a brand, read in the caller's transaction (one workspace,
// under RLS). Every metric is offered with its one source (ADR 0042), by source, then the brand's
// own custom metrics and blends: nothing offered adds two sources together on its own.
import { BLEND_KEY_PREFIX } from "@backcast/core";
import { listBlends, listCustomMetrics, type ScopedTx } from "@backcast/db";
import {
  brandPickedMetrics,
  brandSourcedKeys,
  customMetricSources,
  LISTED_METRICS,
  metricDefinition,
  parseSourcedKey,
} from "@backcast/semantic";
import type { ValueUnit } from "@backcast/ui";
import type { MetricOption } from "../components/reports/module-editor.tsx";
import { blendUnit } from "./blends.ts";
import { providerName } from "./connections.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The group the picker lists a team's blends under, after every source. */
export const BLENDS_GROUP = "Blends";
/** The group the picker lists a team's custom metrics under (ADR 0044), before its blends. */
export const CUSTOM_METRICS_GROUP = "Custom metrics";

const unitOf = (key: string): ValueUnit => {
  const parsed = parseSourcedKey(key);
  return (parsed && metricDefinition(parsed.metric)?.unit) || "count";
};

/**
 * The metrics a brand's reports can pick: each catalog metric on each source the brand has in
 * reports, grouped by source, with the fields its connections picked (ADR 0044) under theirs, then
 * each sheet's or file's columns as their own source, then the brand's custom metrics, then its
 * blends that aren't archived.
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
  const blends = (await listBlends(tx, brandId)).map((b) => ({
    key: `${BLEND_KEY_PREFIX}${b.key}`,
    label: b.label,
    custom: false,
    unit: blendUnit(b.definition, unitOf, b.unit),
    group: BLENDS_GROUP,
    blend: true,
  }));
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
  return [...groups.flatMap(([, list]) => list), ...sheets, ...own, ...blends];
}
