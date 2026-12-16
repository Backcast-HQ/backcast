// The metrics the report builder offers a brand, read in the caller's transaction (one workspace,
// under RLS). With sourced metrics on (ADR 0042), every metric is offered with its one source, by
// source, then the brand's own blends: nothing offered adds two sources together on its own.
import { BLEND_KEY_PREFIX, customMetricsEnabled, sourcedMetricsEnabled } from "@backcast/core";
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
/** The group of bare keys, each adding every source the brand has, until the switch. */
export const BARE_GROUP = "Every source added together (until the switch)";

const unitOf = (key: string): ValueUnit => {
  const parsed = parseSourcedKey(key);
  return (parsed && metricDefinition(parsed.metric)?.unit) || "count";
};

/**
 * The metrics a brand's reports can pick. With the flag off: the catalog's, then the custom
 * metrics from its sheets and files, as bare keys. With it on: each catalog metric on each source
 * the brand has in reports, grouped by source, with the fields its connections picked (ADR 0044)
 * under theirs, then each sheet's or file's columns as their own source, then the brand's blends
 * that aren't archived, then the bare keys until the switch.
 */
export async function reportMetricOptions(
  tx: ScopedTx,
  brandId: string,
  opts: { sourced?: boolean } = {},
): Promise<MetricOption[]> {
  const custom = await customMetricSources(tx, brandId);
  const bare: MetricOption[] = [
    ...LISTED_METRICS.map((m) => ({ key: m.key, label: m.label, custom: false, unit: m.unit })),
    ...custom.map((c) => ({
      key: c.metric,
      label: c.connections[0]?.header ?? c.metric,
      custom: true,
    })),
  ];
  if (!(opts.sourced ?? sourcedMetricsEnabled())) return bare;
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
  // A team's custom metrics (ADR 0044), with their flag: each with its one source, as listed.
  const own: MetricOption[] = customMetricsEnabled()
    ? (await listCustomMetrics(tx, brandId)).map((m) => {
        const source = UUID.test(m.source)
          ? (custom.flatMap((c) => c.connections).find((c) => c.id === m.source)?.name ?? m.source)
          : providerName(m.source);
        return {
          key: m.queryKey,
          label: `${m.label} · ${source}`,
          custom: false,
          unit: m.unit,
          group: CUSTOM_METRICS_GROUP,
        };
      })
    : [];
  const groups = [...bySource].sort(([a], [b]) => a.localeCompare(b));
  return [
    ...groups.flatMap(([, list]) => list),
    ...sheets,
    ...own,
    ...blends,
    // Bare keys still answer until the switch refuses them (ADR 0042, step 9), so a report made
    // before it can still be edited: listed last, saying what they are.
    ...bare.map((o) => ({ ...o, group: BARE_GROUP })),
  ];
}
