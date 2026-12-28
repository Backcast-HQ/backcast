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
import {
  brandMetricTemplates,
  metricKeySources,
  minPlatforms,
  QueryError,
  runQuery,
  type MetricTemplateGroup,
  type TemplateFit,
} from "@backcast/semantic";
import type { ValueUnit } from "@backcast/ui";
import { providerSetup } from "./connectors.ts";
import {
  CUSTOM_GROUP,
  definitionText,
  draftSteps,
  metricChangeLines,
  type MetricOption,
} from "./metric-builder.ts";
import { reportMetricOptions } from "./report-metrics.ts";

/** One entry of a change log, as a card shows it. */
export interface ChangeView {
  id: string;
  /** ISO time, and as people read it. */
  at: string;
  atText: string;
  by: string | null;
  lines: string[];
}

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

/** A metric template (ADR 0045, amended at build) as the template list shows it. */
export interface TemplateView {
  id: string;
  group: MetricTemplateGroup;
  label: string;
  /** Its formula in words. */
  description: string;
  /** What the brand must connect before it can be used, in words, or null when it can be. */
  needs: string | null;
  /** The brand's ad platforms it can add up, each ticked until the person unticks it. */
  platforms: { key: string; name: string }[];
  /** The fewest platforms it adds: 0 when it reads none. */
  minPlatforms: number;
  /** A key none of the brand's custom metrics has: the template's, or numbered after it. */
  key: string;
}

export interface MetricsData {
  metrics: MetricView[];
  /** Every metric template, in order, whether or not the brand can use it yet. */
  templates: TemplateView[];
  /** Every metric the builder offers, by source, then the team's custom metrics. */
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
  const ownKeys = new Set(own.map((m) => m.queryKey));
  const keys = [...offered.map((o) => o.key), ...records.map((m) => m.queryKey)];
  const sources = await metricKeySources(tx, brandId, keys);
  const nameOf = (s: string) => sourceName(s) ?? opts.connections?.get(s) ?? s;
  const options: MetricOption[] = [
    // The reports' list has the team's own as well, and they come last here.
    ...offered
      .filter((o) => !ownKeys.has(o.key))
      .map((o) => ({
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
  const taken = new Set(records.map((m) => m.key));
  const templates = (await brandMetricTemplates(tx, brandId)).map((fit) =>
    templateView(fit, taken, nameOf),
  );
  return { metrics, templates, options, sources: sourceNames };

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
      ],
    };
  }
}

/** A template as the list shows it, for a brand whose custom metrics have the `taken` keys. */
export function templateView(
  fit: TemplateFit,
  taken: ReadonlySet<string>,
  nameOf: (source: string) => string,
): TemplateView {
  const { template, missing, missingPlatforms, platforms } = fit;
  const lacking = missing.map(nameOf);
  if (missingPlatforms > 0) {
    lacking.push(platforms.length === 0 ? "an ad platform" : "another ad platform");
  }
  let key = template.id;
  for (let n = 2; taken.has(key); n++) key = `${template.id}_${n}`;
  return {
    id: template.id,
    group: template.group,
    label: template.label,
    description: template.description,
    needs: lacking.length > 0 ? `Connect ${listText(lacking)} to use` : null,
    platforms: platforms.map((p) => ({ key: p, name: nameOf(p) })),
    minPlatforms: minPlatforms(template),
    key,
  };
}

/** "a", "a and b", "a, b and c". */
function listText(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
