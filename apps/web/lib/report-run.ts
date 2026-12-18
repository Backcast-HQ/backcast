// Runs one tab of a saved report (ADR 0019): each module compiled to query API requests, every
// distinct request run once through the semantic layer, in the caller's transaction (one workspace,
// under RLS). The browser never sends a query: everything here comes from the stored definition
// and the controls' values, which `readControlValues` has already narrowed to what a viewer may
// change.
import { MAX_QUERY_METRICS, type QueryRequest, type QueryResponse } from "@backcast/core";
import type { ScopedTx } from "@backcast/db";
import {
  compileModule,
  pickerFilters,
  requestKey,
  resolveControls,
  type CompiledModule,
  type ControlValues,
  type QueryRole,
  type ReadDefinition,
  type ReadModule,
  type ReadTab,
  type ResolvedControls,
} from "@backcast/reporting";
import { getMetric, QueryError, runQuery } from "@backcast/semantic";
import { loadRunningTargets, type RunningTargets } from "./report-data.ts";

/**
 * What a module saved with a metric that names no source says (ADR 0045): pick one. Nothing
 * rewrites it for the team.
 */
export function pickAMetric(sources: Readonly<Record<string, readonly string[]>> | undefined) {
  const names = Object.keys(sources ?? {}).map((k) => getMetric(k)?.label ?? k);
  const list = new Intl.ListFormat("en-US", { type: "conjunction" }).format(names);
  return names.length === 0
    ? "Pick a metric: edit the report and pick each metric on its source."
    : `Pick a metric: ${list} ${names.length === 1 ? "names" : "name"} no source. Edit the report and pick ${names.length === 1 ? "it" : "each"} on its source, or a custom metric.`;
}

/** One request's answer, or why there isn't one. */
export type Answer = { ok: true; response: QueryResponse } | { ok: false; message: string };

export type ModuleRun =
  | { kind: "broken"; id: string; problems: string[] }
  | {
      kind: "ready";
      module: Extract<ReadModule, { ok: true }>["module"];
      compiled: CompiledModule;
      answers: Partial<Record<QueryRole, Answer>>;
      /** For a targets module: its engagements' targets and their progress. */
      targets?: RunningTargets;
    };

export interface TabRun {
  tab: ReadTab;
  resolved: ResolvedControls;
  modules: ModuleRun[];
}

/** Picks the tab a view asks for by id, or the first. */
export function pickTab(definition: ReadDefinition, tabId: string | undefined): ReadTab {
  const tabs = definition.tabs;
  const first = tabs[0];
  if (!first) throw new Error("a report has at least one tab");
  return tabs.find((t) => t.id === tabId) ?? first;
}

/**
 * Compiles a tab's modules and answers each distinct request once. `run` answers one request; a
 * request it refuses (a QueryError: a custom dimension the brand has turned off, say) fails only
 * the modules that asked for it.
 */
export async function answerTab(
  tab: ReadTab,
  ctx: { brandId: string; today: string; definition: ReadDefinition; resolved: ResolvedControls },
  run: (request: QueryRequest) => Promise<QueryResponse>,
  /** Answers already given, by request: shared across the pages of one view. */
  answers = new Map<string, Promise<Answer>>(),
): Promise<ModuleRun[]> {
  const compiled = tab.modules.map((m) =>
    m.ok
      ? {
          read: m,
          compiled: compileModule(m.module, {
            brandId: ctx.brandId,
            today: ctx.today,
            controls: ctx.definition.controls,
            resolved: ctx.resolved,
          }),
        }
      : { read: m, compiled: null },
  );
  const answer = (request: QueryRequest): Promise<Answer> => {
    const key = requestKey(request);
    let found = answers.get(key);
    if (!found) {
      found = run(request).then(
        (response): Answer => ({ ok: true, response }),
        (error: unknown): Answer => {
          if (error instanceof QueryError) {
            return {
              ok: false,
              message:
                error.reason === "source_required" ? pickAMetric(error.sources) : error.message,
            };
          }
          throw error;
        },
      );
      answers.set(key, found);
    }
    return found;
  };
  // In order, one at a time: the transaction is one connection.
  const runs: ModuleRun[] = [];
  for (const { read, compiled: c } of compiled) {
    if (!read.ok || !c) {
      if (!read.ok) runs.push({ kind: "broken", id: read.id, problems: read.problems });
      continue;
    }
    const got: Partial<Record<QueryRole, Answer>> = {};
    for (const q of c.queries) got[q.role] = await answer(q.request);
    runs.push({
      kind: "ready",
      module: read.module,
      compiled: c,
      answers: withoutOverlapTotals(got),
    });
  }
  return runs;
}

/**
 * A module's answers without its totals when its rows' values overlap (ADR 0044, Decision 5): by
 * a picked dimension that counts one session or person under each value it had, each value is
 * right, but none adds them up, so the table, the pivot and the file show no total row.
 */
export function withoutOverlapTotals(
  answers: Partial<Record<QueryRole, Answer>>,
): Partial<Record<QueryRole, Answer>> {
  const overlaps = [answers.main, answers.cells].some(
    (a) => a?.ok && a.response.meta.warnings.some((w) => w.code === "overlapping_values"),
  );
  if (!overlaps) return answers;
  const { totals: _totals, column_totals: _columns, ...rest } = answers;
  return rest;
}

/** The most values one filter control offers. */
export const MAX_FILTER_CHOICES = 500;

/**
 * A picker's values from rows grouped by its dimension: those with any value, biggest first by
 * the first metric that has one (spend has none by search query), at most `max`: a source's own
 * breakdown (Search Console's queries) can have tens of thousands of values.
 */
export function pickChoices(
  rows: QueryResponse["rows"],
  metrics: readonly string[],
  dimension: string,
  max = MAX_FILTER_CHOICES,
): (string | null)[] {
  const first = metrics.find((m) => rows.some((r) => r.values[m] != null));
  const size = (r: QueryResponse["rows"][number]) => {
    const v = first === undefined ? null : r.values[first];
    return v == null ? null : Number(v);
  };
  const values = rows
    .filter((r) => Object.values(r.values).some((v) => v !== null))
    .map((r) => ({ value: r.dimensions?.[dimension] ?? null, size: size(r) }))
    .sort((a, b) => (b.size ?? -Infinity) - (a.size ?? -Infinity) || 0)
    .map((r) => r.value);
  return [...new Set(values)].slice(0, max);
}

/**
 * A filter control's values, and for a lookup (ADR 0043) the raw values among them with no name
 * yet, which the picker lists after the names.
 */
export interface FilterChoice {
  values: (string | null)[];
  unnamed: string[];
}

/**
 * The values each interactive filter control offers: what the brand's data has for its dimension
 * in the report's days, read with the report's metrics and under its locked filters, so a picker
 * never lists a value they keep out (ADR 0019). A dimension the brand has turned off offers none.
 * By a lookup, the raw values it has no name for are `unnamed` (its answer's `meta.lookups`).
 */
export async function filterChoices(
  tx: ScopedTx,
  opts: {
    brandId: string;
    definition: ReadDefinition;
    resolved: ResolvedControls;
    now: Date;
  },
): Promise<Record<string, FilterChoice>> {
  const { brandId, definition, resolved, now } = opts;
  const metrics = metricsOf(definition).slice(0, MAX_QUERY_METRICS);
  const out: Record<string, FilterChoice> = {};
  for (const c of definition.controls) {
    if (c.type !== "filter" || !c.interactive) continue;
    if (metrics.length === 0) {
      out[c.id] = { values: [], unnamed: [] };
      continue;
    }
    const locked = pickerFilters(definition.controls, c.id).filter(
      (f) => f.dimension !== c.dimension,
    );
    const [only] = locked;
    try {
      const answer = await runQuery(
        tx,
        {
          brand_id: brandId,
          metrics,
          ...resolved.range.days,
          granularity: "total",
          group_by: c.dimension,
          ...(locked.length > 1 ? { filter: locked } : only ? { filter: only } : {}),
        },
        // Which targets a reader may see doesn't matter here: none are asked for.
        { now, reader: "shared" },
      );
      const values = pickChoices(answer.rows, metrics, c.dimension);
      const lookup = answer.meta.lookups?.find((l) => l.key === c.dimension);
      const unnamed = new Set(lookup?.unnamed ?? []);
      out[c.id] = {
        values,
        unnamed: values.filter((v): v is string => v !== null && unnamed.has(v)),
      };
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
      out[c.id] = { values: [], unnamed: [] };
    }
  }
  return out;
}

/** Reads a metrics list from every module that parsed: what a picker's query reads. */
function metricsOf(definition: ReadDefinition): string[] {
  const seen = new Set<string>();
  for (const tab of definition.tabs) {
    for (const m of tab.modules) {
      if (m.ok && "metrics" in m.module) for (const k of m.module.metrics) seen.add(k);
    }
  }
  return [...seen];
}

/**
 * A tab of a report as the reader may see it. The reader decides only which targets come back:
 * `shared` never gets internal ones (ADR 0011, 0019).
 */
export async function runReportTab(
  tx: ScopedTx,
  opts: {
    brandId: string;
    definition: ReadDefinition;
    tabId: string | undefined;
    values: ControlValues;
    today: string;
    now: Date;
    reader: "internal" | "shared";
  },
  answers?: Map<string, Promise<Answer>>,
): Promise<TabRun> {
  const { brandId, definition, today, now, reader } = opts;
  const tab = pickTab(definition, opts.tabId);
  const resolved = resolveControls(definition.controls, opts.values, today);
  const modules = await answerTab(
    tab,
    { brandId, today, definition, resolved },
    (request) => runQuery(tx, request, { now, reader }),
    answers,
  );
  for (const m of modules) {
    if (m.kind !== "ready" || m.module.type !== "targets") continue;
    m.targets = await loadRunningTargets(tx, brandId, m.compiled.range, {
      reader,
      today,
      now,
      ...(m.module.engagement ? { engagementId: m.module.engagement } : {}),
    });
  }
  return { tab, resolved, modules };
}

/**
 * Whether a view asks for every page (`pages=all`), to read or print the whole report. Its own
 * parameter, not a `tab` value, since any tab id could be "all".
 */
export function asksAllPages(pages: string | undefined): boolean {
  return pages === "all";
}

/**
 * The pages a view asks for: every tab in order when `all` (and there's more than one), otherwise
 * the one tab, or the first. One after another, as they share the transaction; a request asked by
 * more than one page runs once.
 */
export async function runReportPages(
  tx: ScopedTx,
  opts: Parameters<typeof runReportTab>[1] & { all: boolean },
): Promise<{ all: boolean; pages: [TabRun, ...TabRun[]] }> {
  const all = opts.all && opts.definition.tabs.length > 1;
  const [first, ...rest] = all ? opts.definition.tabs.map((t) => t.id) : [opts.tabId];
  const answers = new Map<string, Promise<Answer>>();
  const pages: [TabRun, ...TabRun[]] = [await runReportTab(tx, { ...opts, tabId: first }, answers)];
  for (const tabId of rest) pages.push(await runReportTab(tx, { ...opts, tabId }, answers));
  return { all, pages };
}
