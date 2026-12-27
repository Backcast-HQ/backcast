// What a report's modules say in words around their numbers: a title when the team gave none, why
// there's nothing to show, and what to know about an answer. Shared by the page and by the plain
// data a plugin reads (ADR 0059), so the two never say different things.
import type { QueryResponse } from "@backcast/core";
import { MAX_PIVOT_DAYS, type CompileNote, type Module } from "@backcast/reporting";
import { metricInfo, type MetricNames } from "@backcast/semantic";
import { warningNotices } from "./notices.ts";
import { formatDay } from "./dates.ts";
import { dimensionPhrase, isBuiltInDimension } from "./view.ts";

export interface WordsContext {
  locale?: string | undefined;
  /** Custom dimensions' names, by key. */
  dimensions: ReadonlyMap<string, string>;
  /** Custom metrics' and sheets' names, from the module's own answers (`metricNames`). */
  metrics?: MetricNames | undefined;
}

const DEFAULT_TITLES: Record<Module["type"], string> = {
  kpis: "Key numbers",
  scorecard: "Scorecard",
  chart: "Chart",
  table: "Table",
  targets: "Targets",
  text: "",
  column: "",
};

export function autoTitle(module: Exclude<Module, { type: "text" }>, ctx: WordsContext): string {
  if (module.type === "chart" && module.breakdown) {
    return `${metricInfo(module.metrics[0] ?? "", undefined, ctx.metrics).label} by ${dimensionPhrase(module.breakdown, ctx.dimensions)}`;
  }
  if (module.type === "chart")
    return module.metrics.map((m) => metricInfo(m, undefined, ctx.metrics).label).join(", ");
  if (module.type === "table" && "breakdown" in module.rows) {
    return `By ${dimensionPhrase(module.rows.breakdown, ctx.dimensions)}`;
  }
  if (module.type === "table" && "period" in module.rows) return `By ${module.rows.period}`;
  if (module.type === "scorecard")
    return metricInfo(module.metrics[0] ?? "", undefined, ctx.metrics).label;
  return DEFAULT_TITLES[module.type];
}

/** Why a module's query wasn't run at all. */
export function noteText(note: CompileNote, ctx: WordsContext): string {
  switch (note.code) {
    case "filter_excludes_all":
      return `Its own ${dimensionPhrase(note.dimension, ctx.dimensions)} filter and the report's have no value in common, so there's nothing to show.`;
    case "too_many_columns":
      return `A column per day would be ${note.days} columns, more than the ${MAX_PIVOT_DAYS} a table shows. Pick weeks or months in its settings for days this long.`;
    case "too_many_filters":
      return "It filters by more dimensions than one query can, so there's nothing to show.";
  }
}

/** What to know about an answer for days ending `to`: days not synced yet, then its warnings. */
export function answerNotices(response: QueryResponse, ctx: WordsContext, to: string): string[] {
  const label = (key: string) =>
    isBuiltInDimension(key) || ctx.dimensions.has(key)
      ? dimensionPhrase(key, ctx.dimensions)
      : metricInfo(key, undefined, ctx.metrics).label;
  // Days data retention removed from the compared period say so too (ADR 0025).
  const compared = (response.meta.compare_warnings ?? []).filter(
    (w) => w.code === "data_retention",
  );
  const through = response.meta.complete_through;
  return [
    ...(through < to
      ? [
          `Some sources have synced only through ${formatDay(through, ctx.locale)}, so the last days are missing.`,
        ]
      : []),
    ...warningNotices([...response.meta.warnings, ...compared], label, ctx.locale),
  ];
}
