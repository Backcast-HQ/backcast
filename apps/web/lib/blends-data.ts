// What the Fields page shows of a brand's blends (ADR 0042, Decision 4), read in the caller's
// transaction (one workspace, under RLS): the blends from `@backcast/db`, with who made and changed
// them and their change logs, which the query API never carries; their values and parts through
// the semantic layer's `runQuery`, as every reader gets them; and the parts the brand can pick.
import { BLEND_KEY_PREFIX, MAX_QUERY_METRICS, type QueryResponse } from "@backcast/core";
import {
  listBlendChanges,
  listCustomMetrics,
  reportsReadingBlend,
  targetsReadingBlend,
  listBlendOffers,
  listBlends,
  listMembers,
  type BlendRecord,
  type ScopedTx,
} from "@backcast/db";
import {
  blendTemplate,
  brandSourcedKeys,
  customMetricSources,
  isRate,
  LISTED_METRICS,
  metricDefinition,
  parseSourcedKey,
  QueryError,
  runQuery,
} from "@backcast/semantic";
import type { ValueUnit } from "@backcast/ui";
import {
  blendUnit,
  changeLines,
  partKeys,
  type BlendView,
  type OfferView,
  type PartOption,
  type PartView,
} from "./blends.ts";
import { providerSetup } from "./connectors.ts";
import { formatDays } from "./overview.ts";
import { blendParts } from "@backcast/core/blends";

export interface BlendsData {
  /** The brand's blends by key, archived ones too. */
  blends: BlendView[];
  /** The workspace's templates, which brands copy. */
  templates: BlendView[];
  /** Every part the brand can pick, by metric then source. */
  options: PartOption[];
  /** The ready-made blends Backcast offers the brand that nobody has accepted or declined yet. */
  offers: OfferView[];
}

/** A platform's name from its connector, or the provider's key. */
const sourceName = (provider: string) => providerSetup(provider)?.name;

/**
 * The parts the brand can pick: every catalog input people pick from (never a rate: a blend's
 * parts are inputs) on each of its sources the brand has in reports, and each custom metric on
 * each sheet or file in reports that has loaded rows for it.
 */
async function partOptions(
  tx: ScopedTx,
  brandId: string,
): Promise<{ options: PartOption[]; connections: Map<string, string> }> {
  const inputs = LISTED_METRICS.filter((m) => !isRate(m));
  const sourced = await brandSourcedKeys(
    tx,
    brandId,
    inputs.map((m) => m.key),
  );
  const options: PartOption[] = [];
  for (const metric of inputs) {
    for (const key of sourced.get(metric.key) ?? []) {
      const provider = parseSourcedKey(key)?.source ?? "";
      const source = sourceName(provider) ?? provider;
      options.push({
        key,
        label: `${metric.label} · ${source}`,
        metric: metric.label,
        source,
        unit: metric.unit,
      });
    }
  }
  const connections = new Map<string, string>();
  for (const custom of await customMetricSources(tx, brandId)) {
    for (const c of custom.connections) {
      connections.set(c.id, c.name);
      if (!c.inReports) continue;
      options.push({
        key: `${custom.metric}@${c.id}`,
        label: `${c.header} · ${c.name}`,
        metric: c.header,
        source: c.name,
        unit: "count",
      });
    }
  }
  return { options, connections };
}

/** A part's label for a part no option has (a source the brand no longer has in reports). */
function fallbackLabel(key: string, connections: ReadonlyMap<string, string>): string {
  const parsed = parseSourcedKey(key);
  if (!parsed) return key;
  const metric = metricDefinition(parsed.metric);
  const source = connections.get(parsed.source) ?? sourceName(parsed.source) ?? parsed.source;
  return `${metric?.label ?? parsed.metric} · ${source}`;
}

const unitOfKey = (key: string): ValueUnit => {
  const parsed = parseSourcedKey(key);
  return (parsed && metricDefinition(parsed.metric)?.unit) || "count";
};

/** Each blend's value and parts over the days, through the semantic layer, as any reader gets them. */
async function blendValues(
  tx: ScopedTx,
  brandId: string,
  blends: readonly BlendRecord[],
  days: { from: string; to: string },
  now: Date,
): Promise<{ rows: QueryResponse["rows"]; warnings: QueryResponse["meta"]["warnings"] }> {
  const rows: QueryResponse["rows"] = [];
  const warnings: QueryResponse["meta"]["warnings"] = [];
  const keys = blends.map((b) => `${BLEND_KEY_PREFIX}${b.key}`);
  for (let i = 0; i < keys.length; i += MAX_QUERY_METRICS) {
    const answer = await runQuery(
      tx,
      {
        brand_id: brandId,
        metrics: keys.slice(i, i + MAX_QUERY_METRICS),
        ...days,
        granularity: "total",
      },
      { now, sourceName },
    );
    rows.push(...answer.rows);
    warnings.push(...answer.meta.warnings);
  }
  return { rows, warnings };
}

/**
 * Each sourced part's own value over the days, through the semantic layer: an offer's parts, before
 * anyone has accepted it. Null for no data, or when the values can't be worked out right now.
 */
async function partValues(
  tx: ScopedTx,
  brandId: string,
  keys: readonly string[],
  days: { from: string; to: string },
  now: Date,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < keys.length; i += MAX_QUERY_METRICS) {
    try {
      const answer = await runQuery(
        tx,
        {
          brand_id: brandId,
          metrics: keys.slice(i, i + MAX_QUERY_METRICS),
          ...days,
          granularity: "total",
        },
        { now, sourceName },
      );
      for (const [key, value] of Object.entries(answer.rows[0]?.values ?? {})) out.set(key, value);
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
    }
  }
  return out;
}

/** The brand's open ready-made blend offers, each part with its own value over the days. */
async function openOffers(
  tx: ScopedTx,
  brandId: string,
  days: { from: string; to: string },
  label: (key: string) => string,
  opts: { now: Date; formatTime: (at: Date) => string },
): Promise<OfferView[]> {
  const offers = await listBlendOffers(tx, brandId, "open");
  const keys = [...new Set(offers.flatMap((o) => partKeys(o.blend.definition)))];
  const values = keys.length > 0 ? await partValues(tx, brandId, keys, days, opts.now) : new Map();
  return offers.map((o) => ({
    id: o.id,
    key: o.blend.key,
    label: o.blend.label,
    direction: o.blend.direction,
    definition: o.blend.definition,
    parts: blendParts(o.blend.definition).map((p) => ({
      ...p,
      label: label(p.key),
      unit: unitOfKey(p.key),
      value: values.get(p.key) ?? null,
    })),
    offeredAt: o.offeredAt.toISOString(),
    offeredAtText: opts.formatTime(o.offeredAt),
    ...(o.replaces && o.previous
      ? {
          previous: {
            label: metricDefinition(o.replaces.metric)?.label ?? o.replaces.metric,
            value: o.previous.value,
            unit: metricDefinition(o.replaces.metric)?.unit ?? "count",
            days: formatDays(o.previous.from, o.previous.to),
          },
        }
      : {}),
  }));
}

/**
 * The brand's blends, the workspace's templates and the parts the brand can pick. `days` are the
 * complete days the values cover; `formatTime` turns a time into words for the brand's readers.
 */
export async function loadBlends(
  tx: ScopedTx,
  brandId: string,
  days: { from: string; to: string },
  opts: { now: Date; formatTime: (at: Date) => string },
): Promise<BlendsData> {
  const blends = await listBlends(tx, brandId, { archived: true });
  const templates = await listBlends(tx, null);
  const { options, connections } = await partOptions(tx, brandId);
  const labels = new Map(options.map((o) => [o.key, o.label]));
  // A calculated blend's parts may be custom metrics and blends (ADR 0044), by their own names.
  for (const m of await listCustomMetrics(tx, brandId, { archived: true })) {
    labels.set(
      m.queryKey,
      m.source === null ? m.label : `${m.label} · ${sourceName(m.source) ?? m.source}`,
    );
  }
  for (const b of blends) labels.set(`${BLEND_KEY_PREFIX}${b.key}`, b.label);
  for (const b of [...blends, ...templates]) {
    for (const key of partKeys(b.definition)) {
      if (!labels.has(key)) labels.set(key, fallbackLabel(key, connections));
    }
  }
  const names = new Map((await listMembers(tx)).map((m) => [m.userId, m.name ?? m.email]));
  const person = (id: string | null) => (id ? (names.get(id) ?? null) : null);

  let answer: Awaited<ReturnType<typeof blendValues>> = { rows: [], warnings: [] };
  let failed: string | null = null;
  try {
    answer = await blendValues(tx, brandId, blends, days, opts.now);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    failed = `Its value can't be worked out right now: ${error.message}`;
  }
  const row = answer.rows[0];

  const view = async (b: BlendRecord, withValues: boolean): Promise<BlendView> => {
    const metric = `${BLEND_KEY_PREFIX}${b.key}`;
    const parts: PartView[] = blendParts(b.definition).map((p) => ({
      ...p,
      label: labels.get(p.key) ?? p.key,
      unit: unitOfKey(p.key),
      value: withValues ? (row?.parts?.[metric]?.[p.key] ?? null) : null,
    }));
    const notes: string[] = [];
    if (withValues && failed) notes.push(failed);
    for (const w of answer.warnings) {
      if (withValues && w.code === "attribution_overlap" && w.metric === metric) {
        const who = w.providers.map((p) => sourceName(p) ?? p).join(" and ");
        notes.push(
          `It adds conversions that ${who} each credit to themselves, so one sale can be counted more than once.`,
        );
      }
    }
    const changes = await listBlendChanges(tx, b.id);
    // What reads a brand's blend, so the page offers Delete only when nothing does.
    const readers =
      b.brandId === null
        ? []
        : [
            ...(await reportsReadingBlend(tx, b.brandId, b.key)).map(
              (r) => `the report “${r.name}”`,
            ),
            ...[
              ...new Set((await targetsReadingBlend(tx, b.brandId, b.key)).map((t) => t.owner)),
            ].map((owner) => `a target on “${owner}”`),
          ];
    return {
      id: b.id,
      key: b.key,
      label: b.label,
      direction: b.direction,
      definition: b.definition,
      unit: blendUnit(b.definition, unitOfKey, b.unit),
      value: withValues ? (row?.values[metric] ?? null) : null,
      parts,
      archived: b.archivedAt !== null,
      templateKey: b.templateKey,
      templateLabel: b.templateKey ? (blendTemplate(b.templateKey)?.label ?? null) : null,
      madeBy: person(b.createdBy),
      madeAt: b.createdAt.toISOString(),
      madeAtText: opts.formatTime(b.createdAt),
      changedBy: person(b.updatedBy),
      changedAt: b.updatedAt.toISOString(),
      changedAtText: opts.formatTime(b.updatedAt),
      notes,
      readers,
      changes: changes.map((c) => ({
        id: c.id,
        at: c.changedAt.toISOString(),
        atText: opts.formatTime(c.changedAt),
        by: person(c.changedBy),
        lines: changeLines(c.detail, labels),
      })),
    };
  };
  // One at a time: they share the transaction's connection.
  const offers = await openOffers(
    tx,
    brandId,
    days,
    (key) => labels.get(key) ?? fallbackLabel(key, connections),
    opts,
  );
  const out: BlendsData = { blends: [], templates: [], options, offers };
  for (const b of blends) out.blends.push(await view(b, true));
  for (const t of templates) out.templates.push(await view(t, false));
  return out;
}

/**
 * The brand's open ready-made blend offers on their own, each part with its value over the days:
 * what the Overview's card shows (ADR 0042, Migration: "a card offering the ready-made blends").
 */
export async function loadOffers(
  tx: ScopedTx,
  brandId: string,
  days: { from: string; to: string },
  opts: { now: Date; formatTime: (at: Date) => string },
): Promise<OfferView[]> {
  const connections = new Map<string, string>();
  for (const custom of await customMetricSources(tx, brandId)) {
    for (const c of custom.connections) connections.set(c.id, c.name);
  }
  return openOffers(tx, brandId, days, (key) => fallbackLabel(key, connections), opts);
}
