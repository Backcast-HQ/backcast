// What the Fields page shows of a brand's custom metrics (ADR 0044, Decision 9), read in the
// caller's transaction (one workspace, under RLS): the metrics from `@backcast/db`, with who made
// and changed them and their change logs, which the query API never carries; their values through
// the semantic layer's `runQuery`, as every reader gets them; and every metric the builder offers,
// each with the sources it reads.
import type { MetricNode } from "@backcast/core";
import {
  listCustomMetricChanges,
  listCustomMetrics,
  listMembers,
  readersOfMetric,
  type CustomMetricRecord,
  type ScopedTx,
} from "@backcast/db";
import { metricKeySources, QueryError, runQuery } from "@backcast/semantic";
import type { ValueUnit } from "@backcast/ui";
import { providerSetup } from "./connectors.ts";
import {
  CUSTOM_GROUP,
  definitionText,
  draftSteps,
  metricChangeLines,
  type MetricOption,
} from "./metric-builder.ts";
import type { ChangeView } from "./blends.ts";
import { reportMetricOptions } from "./report-metrics.ts";

/** A custom metric as its card shows it. */
export interface MetricView {
  id: string;
  key: string;
  /** What it's asked for by: `metric.<key>@<source>`, or `metric.<key>` across sources. */
  queryKey: string;
  /** Its one source, or null when it reads several (ADR 0045). */
  source: string | null;
  /** The sources it reads, by name: "GA4", or "GA4, Meta Ads". */
  sourceName: string;
  label: string;
  direction: "up" | "down" | "neutral";
  unit: ValueUnit;
  definition: MetricNode;
  /** Its steps in words. */
  text: string;
  /** Whether the builder can take its steps apart to edit them; otherwise only its name and unit. */
  stepsEditable: boolean;
  /** Its value over the card's days, or null for no data. */
  value: string | null;
  /** Why its value can't be worked out right now, in words. */
  note: string | null;
  archived: boolean;
  madeBy: string | null;
  madeAt: string;
  madeAtText: string;
  changedBy: string | null;
  changedAt: string;
  changedAtText: string;
  changes: ChangeView[];
  /** What reads it, in words: while anything does, it can be archived but not deleted. */
  readers: string[];
}

export interface MetricsData {
  metrics: MetricView[];
  /** Every metric the builder offers, by source, then the team's custom metrics and blends. */
  options: MetricOption[];
  /** Each source's name, by key. */
  sources: Record<string, string>;
}

/** A platform's name from its connector, or the provider's key. */
const sourceName = (provider: string) => providerSetup(provider)?.name;

/**
 * The brand's custom metrics and what the builder offers. `days` are the complete days the values
 * cover; `fields` labels what a filter's conditions read; `formatTime` turns a time into words.
 */
export async function loadCustomMetrics(
  tx: ScopedTx,
  brandId: string,
  days: { from: string; to: string },
  opts: {
    now: Date;
    formatTime: (at: Date) => string;
    fields: ReadonlyMap<string, string>;
    /** A sheet's or file's connection name, by id. */
    connections?: ReadonlyMap<string, string>;
  },
): Promise<MetricsData> {
  const records = await listCustomMetrics(tx, brandId, { archived: true });
  const offered = await reportMetricOptions(tx, brandId);
  const own = records.filter((m) => m.archivedAt === null);
  const keys = [...offered.map((o) => o.key), ...records.map((m) => m.queryKey)];
  const sources = await metricKeySources(tx, brandId, keys);
  const nameOf = (s: string) => sourceName(s) ?? opts.connections?.get(s) ?? s;
  const options: MetricOption[] = [
    ...offered.map((o) => ({
      key: o.key,
      label: o.label,
      group: o.group ?? "",
      unit: o.unit ?? "count",
      sources: sources.get(o.key) ?? [],
    })),
    ...own.map((m) => ({
      key: m.queryKey,
      label: m.source === null ? m.label : `${m.label} · ${nameOf(m.source)}`,
      group: CUSTOM_GROUP,
      unit: m.unit,
      sources: sources.get(m.queryKey) ?? (m.source === null ? [] : [m.source]),
    })),
  ].filter((o) => o.sources.length > 0);
  const sourceNames: Record<string, string> = {};
  for (const s of new Set([...sources.values()].flat())) {
    sourceNames[s] = nameOf(s);
  }
  const metricLabels = new Map(options.map((o) => [o.key, o.label]));
  for (const m of records) {
    if (!metricLabels.has(m.queryKey)) metricLabels.set(m.queryKey, m.label);
  }
  const labels = {
    metrics: metricLabels,
    fields: opts.fields,
    sources: new Map(Object.entries(sourceNames)),
  };
  const describe = (node: MetricNode) => definitionText(node, labels);
  const names = new Map((await listMembers(tx)).map((m) => [m.userId, m.name ?? m.email]));
  const person = (id: string | null) => (id ? (names.get(id) ?? null) : null);

  const metrics: MetricView[] = [];
  // One at a time: they share the transaction's connection.
  for (const m of records) metrics.push(await view(m));
  return { metrics, options, sources: sourceNames };

  async function view(m: CustomMetricRecord): Promise<MetricView> {
    let value: string | null = null;
    let note: string | null = null;
    try {
      const answer = await runQuery(
        tx,
        { brand_id: brandId, metrics: [m.queryKey], ...days, granularity: "total" },
        { now: opts.now, sourceName },
      );
      value = answer.rows[0]?.values[m.queryKey] ?? null;
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
      note = `Its value can't be worked out right now: ${error.message}`;
    }
    const readers = await readersOfMetric(tx, brandId, m.queryKey, m.id);
    const changes = await listCustomMetricChanges(tx, m.id);
    return {
      id: m.id,
      key: m.key,
      queryKey: m.queryKey,
      source: m.source,
      sourceName: (sources.get(m.queryKey) ?? (m.source === null ? [] : [m.source]))
        .map(nameOf)
        .join(", "),
      label: m.label,
      direction: m.direction,
      unit: m.unit,
      definition: m.definition,
      text: describe(m.definition),
      stepsEditable: draftSteps(m.definition) !== null,
      value,
      note,
      archived: m.archivedAt !== null,
      madeBy: person(m.createdBy),
      madeAt: m.createdAt.toISOString(),
      madeAtText: opts.formatTime(m.createdAt),
      changedBy: person(m.updatedBy),
      changedAt: m.updatedAt.toISOString(),
      changedAtText: opts.formatTime(m.updatedAt),
      changes: changes.map((c) => ({
        id: c.id,
        at: c.changedAt.toISOString(),
        atText: opts.formatTime(c.changedAt),
        by: person(c.changedBy),
        lines: metricChangeLines(c.detail, describe),
      })),
      readers: [
        ...readers.reports.map((r) => `the report “${r.name}”`),
        ...[...new Set(readers.targets.map((t) => t.owner))].map((o) => `a target on “${o}”`),
        ...readers.customMetrics.map((c) => `the custom metric “${c.label}”`),
        ...readers.blends.map((b) => `the blend “${b.label}”`),
      ],
    };
  }
}
