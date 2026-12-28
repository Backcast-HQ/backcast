// A report's run as plain data (ADR 0059): what each module shows, with its words, its numbers as
// exact decimals and its changes worked out, for a plugin to read. Pure: it takes the same TabRun
// the page draws, sorted, cut and labeled by the same functions.
import type { QueryResponse, QueryRow } from "@backcast/core";
import { relativeChange } from "@backcast/core/format";
import type {
  PublishedReportModule,
  PublishedReportRow,
  PublishedReportTab,
  PublishedReportTarget,
} from "@backcast/plugin-api";
import type { DataModule } from "@backcast/reporting";
import { metricInfo, type MetricNames, type RunningTargets } from "@backcast/semantic";
import {
  breakdownRows,
  dimensionLabel,
  isApproximate,
  metricNames,
  tableLines,
  valueLabel,
} from "./view.ts";
import { changeCaveat, removedByRetention } from "./retention.ts";
import type { ModuleRun, TabRun } from "./run.ts";
import { describeProgress, describeTarget } from "./target-words.ts";
import { answerNotices, autoTitle, noteText, type WordsContext } from "./words.ts";

/** The most rows one module gives: a breakdown by search query can have tens of thousands. */
export const MAX_RUN_ROWS = 200;

/** Words come in US English, whoever reads them next. */
const LOCALE = "en-US";

type Values = Record<string, string | null | undefined>;

/** A change as an exact-looking ratio, "0.125" for 12.5% up: never an exponent. */
function changeOf(value: string | null, previous: string | null): string | null {
  const change = relativeChange(value, previous);
  return change === null
    ? null
    : change
        .toFixed(6)
        .replace(/\.?0+$/, "")
        .replace(/^-0$/, "0");
}

function rowOf(
  metrics: readonly string[],
  row: { label: string | null; from: string; to: string; values: Values; previous?: Values },
  compared: boolean,
): PublishedReportRow {
  const pick = (values: Values) =>
    Object.fromEntries(metrics.map((k) => [k, values[k] ?? null] as const));
  const values = pick(row.values);
  const previous = row.previous ? pick(row.previous) : undefined;
  return {
    label: row.label,
    from: row.from,
    to: row.to,
    values,
    ...(previous ? { previous } : {}),
    ...(previous && compared
      ? {
          change: Object.fromEntries(
            metrics.map((k) => [k, changeOf(values[k] ?? null, previous[k] ?? null)]),
          ),
        }
      : {}),
  };
}

/** The rows a module shows, in its order, and how many it leaves out. */
function shownRows(
  module: DataModule,
  main: QueryResponse,
  compared: boolean,
): { rows: PublishedReportRow[]; more: number } {
  const { metrics } = module;
  const cut = (rows: PublishedReportRow[], more: number) => ({
    rows: rows.slice(0, MAX_RUN_ROWS),
    more: more + Math.max(0, rows.length - MAX_RUN_ROWS),
  });
  if (module.type === "table") {
    const byBreakdown = "breakdown" in module.rows;
    const { lines, more } = tableLines(module, main, () => "");
    return cut(
      lines.map((l) =>
        rowOf(
          metrics,
          {
            label: byBreakdown ? l.label : null,
            from: l.from,
            to: l.to,
            values: l.values,
            ...(l.previous ? { previous: l.previous } : {}),
          },
          compared,
        ),
      ),
      more,
    );
  }
  if (module.type === "chart" && module.breakdown) {
    const [first] = main.rows;
    const { rows, more } = breakdownRows(main, module.breakdown, metrics, module.limit);
    return cut(
      rows.map((r) =>
        rowOf(
          metrics,
          {
            label: r.label,
            from: first?.from ?? "",
            to: first?.to ?? "",
            values: r.values,
            ...(r.previous ? { previous: r.previous } : {}),
          },
          compared,
        ),
      ),
      more,
    );
  }
  return cut(
    main.rows.map((r, i) => queryRow(metrics, r, main.compare_rows?.[i], null, compared)),
    0,
  );
}

function queryRow(
  metrics: readonly string[],
  row: QueryRow,
  before: QueryRow | undefined,
  label: string | null,
  compared: boolean,
): PublishedReportRow {
  return rowOf(
    metrics,
    {
      label,
      from: row.from,
      to: row.to,
      values: row.values,
      ...(before ? { previous: before.values } : {}),
    },
    compared,
  );
}

/** A pivot's cells for the rows shown: one row per value and period with data. */
function pivotCells(
  module: DataModule,
  cells: QueryResponse,
  shown: readonly PublishedReportRow[],
): PublishedReportRow[] {
  if (module.type !== "table" || !("breakdown" in module.rows)) return [];
  const dimension = module.rows.breakdown;
  const labels = new Set(shown.map((r) => r.label));
  return cells.rows.flatMap((r) => {
    const label = valueLabel(dimension, r.dimensions?.[dimension] ?? null);
    return labels.has(label) ? [queryRow(module.metrics, r, undefined, label, false)] : [];
  });
}

function targetsOf(running: RunningTargets, currency: string): PublishedReportTarget[] {
  return running.engagements.flatMap(({ engagement, targets }) =>
    targets.map((t) => {
      const p = running.progress.get(t.id);
      return {
        engagement: engagement.name,
        metric: t.metricKey,
        target: describeTarget(t, currency, LOCALE, running.names),
        value: t.value,
        actual: p?.kind === "measured" ? p.actual : null,
        status: p?.kind === "measured" ? p.progress.status : null,
        progress: p ? describeProgress(p, t, currency, LOCALE, running.names) : null,
      };
    }),
  );
}

function moduleData(
  run: ModuleRun,
  ctx: WordsContext & { currency: string },
): PublishedReportModule | null {
  if (run.kind === "broken") {
    return {
      id: run.id,
      type: "unavailable",
      title: "",
      message: "This module can't be shown.",
      notices: [],
      metrics: [],
      rows: [],
      more: 0,
    };
  }
  const { module, compiled, answers } = run;
  // A column only lays others out; they're listed themselves.
  if (module.type === "column") return null;
  const answered = Object.values(answers).flatMap((a) => (a?.ok ? [a.response] : []));
  const names: MetricNames = metricNames(answered);
  const words = { ...ctx, metrics: names };
  const base = {
    id: module.id,
    type: module.type,
    title: module.title ?? (module.type === "text" ? "" : autoTitle(module, words)),
    ...(module.subtitle ? { subtitle: module.subtitle } : {}),
    notices: [] as string[],
    metrics: [],
    rows: [],
    more: 0,
  };
  if (module.type === "text") return { ...base, text: module.body ?? "" };
  if (module.type === "targets") {
    return { ...base, targets: run.targets ? targetsOf(run.targets, ctx.currency) : [] };
  }
  const range = { ...compiled.range };
  const metrics = module.metrics.map((key) => {
    const info = metricInfo(key, undefined, names);
    return {
      key,
      label: info.label,
      unit: info.unit,
      ...(isApproximate(key) ? { approximate: true as const } : {}),
    };
  });
  const [note] = compiled.notes;
  if (note) return { ...base, metrics, range, message: noteText(note, words) };
  const main = answers.main;
  if (!main) return { ...base, metrics, range };
  if (!main.ok) return { ...base, metrics, range, message: main.message };
  const { response } = main;
  const compare = response.meta.compare_range;
  // Where retention removed part of either period, the page shows no change, and nor does this.
  const removed = removedByRetention([
    ...response.meta.warnings,
    ...(response.meta.compare_warnings ?? []),
  ]);
  const compared = changeCaveat(removed, compiled.range, compare) === undefined;
  const breakdown =
    module.type === "chart"
      ? module.breakdown
      : module.type === "table" && "breakdown" in module.rows
        ? module.rows.breakdown
        : undefined;
  const { rows, more } = shownRows(module, response, compared);
  const totals = answers.totals?.ok ? answers.totals.response : undefined;
  const [total] = totals?.rows ?? [];
  return {
    ...base,
    metrics,
    range,
    ...(compare ? { compare: { from: compare.from, to: compare.to } } : {}),
    notices: answerNotices(response, words, compiled.range.to),
    ...(breakdown ? { breakdown: dimensionLabel(breakdown, ctx.dimensions) } : {}),
    rows,
    more,
    ...(total
      ? { total: queryRow(module.metrics, total, totals?.compare_rows?.[0], null, compared) }
      : {}),
    ...(answers.cells?.ok ? { cells: pivotCells(module, answers.cells.response, rows) } : {}),
  };
}

/** One page of a report's run, as plain data. */
export function tabData(
  run: TabRun,
  ctx: { currency: string; dimensions: ReadonlyMap<string, string> },
): PublishedReportTab {
  return {
    id: run.tab.id,
    name: run.tab.name,
    modules: run.modules.flatMap((m) => {
      const data = moduleData(m, { ...ctx, locale: LOCALE });
      return data ? [data] : [];
    }),
  };
}
