// The metrics the report builder offers a brand, read in the caller's transaction (one workspace,
// under RLS). Every metric is offered with its one source (ADR 0042), by source, then the brand's
// own blends: nothing offered adds two sources together on its own.
import { BLEND_KEY_PREFIX } from "@backcast/core";
import { listBlends, type ScopedTx } from "@backcast/db";
import {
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

/** The group the picker lists a team's blends under, after every source. */
export const BLENDS_GROUP = "Blends";

const unitOf = (key: string): ValueUnit => {
  const parsed = parseSourcedKey(key);
  return (parsed && metricDefinition(parsed.metric)?.unit) || "count";
};

/**
 * The metrics a brand's reports can pick: each catalog metric on each source the brand has in
 * reports, grouped by source, then each sheet's or file's columns as their own source, then the
 * brand's blends that aren't archived.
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
    unit: blendUnit(b.definition, unitOf),
    group: BLENDS_GROUP,
    blend: true,
  }));
  const groups = [...bySource].sort(([a], [b]) => a.localeCompare(b));
  return [...groups.flatMap(([, list]) => list), ...sheets, ...blends];
}
