import type { QueryResponse, QueryRow, QueryTarget } from "@backcast/core";
import {
  MAX_PIVOT_DAYS,
  type ChartModule,
  type KpisModule,
  type ScorecardModule,
  type Module,
  type TableModule,
} from "@backcast/reporting";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  ChartLegend,
  cn,
  ComboChart,
  formatChange,
  formatValue,
  LineChart,
  relativeChange,
  SeriesLegend,
  BreakdownBarChart,
  MapChart,
  PieChart,
  US_STATES,
  WORLD,
} from "@backcast/ui";
import { Fragment, type ReactNode } from "react";
import { inSentence } from "../../lib/labels.ts";
import { changeTone, formatDay, formatDays } from "../../lib/overview.ts";
import { describeChange } from "../../lib/report.ts";
import type { Answer, ModuleRun } from "../../lib/report-run.ts";
import {
  barParts,
  breakdownBars,
  breakdownRows,
  columnMax,
  differenceWords,
  shade,
  tableNumbers,
  canShare,
  comboParts,
  dimensionLabel,
  dimensionPhrase,
  isBuiltInDimension,
  donutSlices,
  funnelSteps,
  mapPlaces,
  metricInfo,
  offeredBlendText,
  paragraphs,
  inColumns,
  pivotGrid,
  sparkPaths,
  tableLines,
  type MapPlace,
  APPROXIMATE_NOTE,
  isApproximate,
  blendPartsOf,
  blendRows,
  metricNames,
  type MetricInfo,
  type MetricNames,
  type PartsRow,
  type Slice,
  type Step,
} from "../../lib/report-view.ts";
import { warningNotices } from "../../lib/notices.ts";
import {
  changeCaveat,
  comparedRemovedFor,
  emptyLabel,
  removedByRetention,
  removedFor,
} from "../../lib/retention.ts";
import { EmptyValue } from "../empty-value.tsx";

/** What data retention removed from a module's query, main or compared period (ADR 0025). */
const removedOf = (response: QueryResponse) =>
  removedByRetention([...response.meta.warnings, ...(response.meta.compare_warnings ?? [])]);
import { KpiTile } from "../kpi-tile.tsx";
import { RunningTargetsList } from "../running-targets.tsx";
import { GRID_CLASSES, HEIGHT_CLASSES, WIDTH_CLASSES } from "./module-layout.ts";

export interface ViewContext {
  currency: string;
  timeZone: string;
  locale?: string | undefined;
  /** Whether internal targets are shown: decides how an empty targets module reads. */
  internal: boolean;
  /** Custom dimensions' names, by key. */
  dimensions: ReadonlyMap<string, string>;
  /** Where a data module's numbers download as CSV, when the view offers it. */
  csvHref?: ((moduleId: string) => string) | undefined;
  /** Module titles' heading level, 3 when they sit under a page's own heading. Default 2. */
  titleLevel?: 3 | undefined;
  /** Blends' and sheets' names, from the module's own answers (`metricNames`). */
  metrics?: MetricNames | undefined;
}

/** One tab's modules on a grid: one column on a phone, the modules' widths from 640 px. */
export function ModuleGrid({ runs, ctx }: { runs: readonly ModuleRun[]; ctx: ViewContext }) {
  const placed = inColumns(runs);
  const cell = (run: ModuleRun) =>
    run.kind === "broken" ? (
      <div key={run.id} className="min-w-0 sm:col-span-12">
        <ModuleView run={run} ctx={ctx} />
      </div>
    ) : (
      <div
        key={run.module.id}
        className={cn(
          "min-w-0",
          WIDTH_CLASSES[run.module.width ?? "full"],
          HEIGHT_CLASSES[run.module.height ?? 1],
        )}
      >
        <ModuleView run={run} ctx={ctx} />
      </div>
    );
  return (
    <div className={GRID_CLASSES}>
      {placed.map((p) =>
        "inside" in p ? (
          // A column with nothing in it shows nothing.
          p.inside.length === 0 ? null : (
            <div
              key={p.column.id}
              className={cn(
                "min-w-0 self-start",
                WIDTH_CLASSES[p.column.width ?? "full"],
                p.column.divider && "sm:border-l sm:border-border sm:pl-4",
              )}
            >
              <div className={GRID_CLASSES}>{p.inside.map(cell)}</div>
            </div>
          )
        ) : (
          cell(p.run)
        ),
      )}
    </div>
  );
}

/** One module as a report shows it, or why it can't be: the grid's cell, and the builder's. */
export function ModuleView({ run, ctx }: { run: ModuleRun; ctx: ViewContext }) {
  if (run.kind === "ready") {
    // A blend or a sheet's column is named by the answers that read it (ADR 0042).
    const answered = Object.values(run.answers).flatMap((a) => (a?.ok ? [a.response] : []));
    return <ModuleCard run={run} ctx={{ ...ctx, metrics: metricNames(answered) }} />;
  }
  return (
    <Card className="flex h-full flex-col gap-2">
      <CardTitle>This module can&apos;t be shown</CardTitle>
      <ul className="list-disc pl-5 text-sm text-text-2">
        {run.problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </Card>
  );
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

function ModuleCard({
  run,
  ctx,
}: {
  run: Extract<ModuleRun, { kind: "ready" }>;
  ctx: ViewContext;
}) {
  const { module } = run;
  // A column shows only what it holds, which the grid lays out inside it.
  if (module.type === "column") return null;
  if (module.type === "text") {
    return (
      <section className="flex h-full flex-col gap-2 py-1" aria-label={module.title ?? "Text"}>
        {module.title ? (
          <h2 className="font-display text-lg font-bold" aria-level={ctx.titleLevel}>
            {module.title}
          </h2>
        ) : null}
        {module.subtitle ? <p className="-mt-1 text-sm text-muted">{module.subtitle}</p> : null}
        {paragraphs(module.body).map((p, i) => (
          <p key={i} className="text-sm whitespace-pre-line text-text-2">
            {p}
          </p>
        ))}
      </section>
    );
  }
  const title = module.title ?? autoTitle(module, ctx);
  const answer = run.answers.main;
  const offered = module.type === "targets" ? [] : (module.offered_blends ?? []);
  // A scorecard is its own frame: one tile, no card around it. With a problem to say, it's a card.
  if (
    module.type === "scorecard" &&
    run.compiled.notes.length === 0 &&
    offered.length === 0 &&
    answer?.ok
  ) {
    return (
      <Scorecard
        module={module}
        response={answer.response}
        spark={run.answers.spark}
        ctx={ctx}
        title={title}
        range={run.compiled.range}
        compared={run.compiled.compare !== "none"}
      />
    );
  }
  return (
    <Card className="flex h-full flex-col gap-3 break-inside-avoid">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <CardTitle aria-level={ctx.titleLevel}>{title}</CardTitle>
          {module.subtitle ? <p className="text-sm text-muted">{module.subtitle}</p> : null}
        </div>
        {ctx.csvHref &&
        module.type !== "targets" &&
        run.answers.main?.ok &&
        // A pivot without its cells has no file.
        (module.type !== "table" || !module.columns || run.answers.cells?.ok) ? (
          <a
            href={ctx.csvHref(module.id)}
            download
            className="shrink-0 text-[13px] text-action underline underline-offset-2 print:hidden"
            aria-label={`Download ${title} as CSV`}
          >
            CSV
          </a>
        ) : null}
      </div>
      <ModuleBody run={run} ctx={ctx} title={title} />
      {offered.map((o) => (
        // The move to sources (ADR 0042): the parts side by side until the team decides.
        <Alert key={`${o.blend} ${o.metric}`} tone="info">
          {offeredBlendText(o, ctx.metrics, ctx.locale)}
        </Alert>
      ))}
    </Card>
  );
}

export function autoTitle(module: Exclude<Module, { type: "text" }>, ctx: ViewContext): string {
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

function ModuleBody({
  run,
  ctx,
  title,
}: {
  run: Extract<ModuleRun, { kind: "ready" }>;
  ctx: ViewContext;
  title: string;
}) {
  const { module, compiled, answers } = run;
  if (module.type === "targets") {
    return run.targets ? (
      <RunningTargetsList
        running={run.targets}
        currency={ctx.currency}
        locale={ctx.locale}
        empty={
          ctx.internal
            ? "No engagement that ran in these days has targets."
            : "No shared targets on the engagements that ran in these days."
        }
      />
    ) : null;
  }
  if (module.type === "text" || module.type === "column") return null;
  const note = compiled.notes[0];
  if (note) {
    return (
      <p className="text-sm text-text-2">
        {note.code === "filter_excludes_all"
          ? `Its own ${dimensionPhrase(note.dimension, ctx.dimensions)} filter and the report's have no value in common, so there's nothing to show.`
          : note.code === "too_many_columns"
            ? `A column per day would be ${note.days} columns, more than the ${MAX_PIVOT_DAYS} a table shows. Pick weeks or months in its settings for days this long.`
            : "It filters by more dimensions than one query can, so there's nothing to show."}
      </p>
    );
  }
  const main = answers.main;
  if (!main) return null;
  if (!main.ok) return <Alert tone="warning">{main.message}</Alert>;
  const response = main.response;
  const days = formatDays(compiled.range.from, compiled.range.to, ctx.locale);
  return (
    <>
      <p className="-mt-1 text-xs text-muted">
        {days}
        {compiled.compare !== "none" && response.meta.compare_range
          ? ` · vs ${formatDays(response.meta.compare_range.from, response.meta.compare_range.to, ctx.locale)}`
          : null}
      </p>
      <Notices response={response} ctx={ctx} to={compiled.range.to} />
      {module.type === "kpis" || module.type === "scorecard" ? (
        <Kpis module={module} response={response} spark={answers.spark} ctx={ctx} />
      ) : module.type === "chart" ? (
        <Chart module={module} response={response} ctx={ctx} title={title} range={compiled.range} />
      ) : module.columns ? (
        <Pivot
          module={module}
          main={response}
          cells={answers.cells}
          totals={answers.totals}
          columnTotals={answers.column_totals}
          ctx={ctx}
          title={title}
          to={compiled.range.to}
        />
      ) : (
        <Table
          module={module}
          response={response}
          totals={answers.totals}
          ctx={ctx}
          title={title}
          to={compiled.range.to}
        />
      )}
      {module.type === "kpis" || module.type === "scorecard"
        ? null
        : module.metrics
            .map((key) => metricInfo(key, module.directions, ctx.metrics))
            .filter((m) => m.blend)
            .map((m) => (
              <BlendParts
                key={m.key}
                blend={m}
                parts={blendPartsOf(response, m.key)}
                rows={blendRows(
                  module,
                  response,
                  m.key,
                  (r) => periodLabel(r, ctx.locale),
                  answers.totals?.ok ? answers.totals.response : undefined,
                )}
                ctx={ctx}
              />
            ))}
    </>
  );
}

/**
 * A blend's parts, one step from its value (ADR 0042): a disclosure with each part by its metric
 * and source, for each row the module shows. Backcast never shows a blend without its parts.
 */
function BlendParts({
  blend,
  parts,
  rows,
  ctx,
}: {
  blend: MetricInfo;
  parts: readonly string[];
  rows: readonly PartsRow[];
  ctx: ViewContext;
}) {
  if (parts.length === 0) return null;
  const info = parts.map((k) => metricInfo(k, undefined, ctx.metrics));
  const value = (row: PartsRow, m: MetricInfo) =>
    formatValue(row.parts[m.key] ?? null, {
      unit: m.unit,
      currency: ctx.currency,
      locale: ctx.locale,
    }) ?? "No data";
  const [only] = rows;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-text-2">
        Parts of {blend.label}
        <span className="sr-only">, a blend</span>
      </summary>
      {rows.length === 1 && only ? (
        <dl className="mt-1.5 flex flex-col gap-1">
          {info.map((m) => (
            <div key={m.key} className="flex items-baseline justify-between gap-2">
              <dt className="min-w-0 text-text-2">{m.label}</dt>
              <dd className="tabular font-mono">{value(only, m)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div
          className="mt-1.5 max-h-80 overflow-auto"
          role="region"
          aria-label={`Parts of ${blend.label}`}
          tabIndex={0}
        >
          <table className="w-full text-left">
            <caption className="sr-only">Each part of {blend.label}, row by row</caption>
            <thead className="text-muted">
              <tr>
                <th scope="col" className="py-1 pr-2 font-medium">
                  <span className="sr-only">Row</span>
                </th>
                {info.map((m) => (
                  <th key={m.key} scope="col" className="py-1 pl-2 text-right font-medium">
                    {m.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular font-mono">
              {rows.map((row, i) => (
                <tr key={`${row.label}-${i}`} className="border-t border-sunken">
                  <th scope="row" className="py-1 pr-2 text-left font-sans font-normal">
                    {row.label}
                  </th>
                  {info.map((m) => (
                    <td key={m.key} className="py-1 pl-2 text-right">
                      {value(row, m)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

function Notices({ response, ctx, to }: { response: QueryResponse; ctx: ViewContext; to: string }) {
  const label = (key: string) =>
    isBuiltInDimension(key) || ctx.dimensions.has(key)
      ? dimensionPhrase(key, ctx.dimensions)
      : metricInfo(key, undefined, ctx.metrics).label;
  // Days data retention removed from the compared period say so too (ADR 0025).
  const compared = (response.meta.compare_warnings ?? []).filter(
    (w) => w.code === "data_retention",
  );
  const notices = warningNotices([...response.meta.warnings, ...compared], label, ctx.locale);
  const partial = response.meta.complete_through < to;
  if (notices.length === 0 && !partial) return null;
  return (
    <ul className="flex flex-col gap-1 text-xs text-text-2">
      {partial ? (
        <li>
          Some sources have synced only through{" "}
          {formatDay(response.meta.complete_through, ctx.locale)}, so the last days are missing.
        </li>
      ) : null}
      {notices.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

/** The value in force at the end of the days, of the first primary target for a metric. */
function targetFor(targets: readonly QueryTarget[] | undefined, metric: string) {
  const own = (targets ?? []).filter((t) => t.metric === metric);
  const t = own.find((x) => x.primary) ?? own[0];
  const value = t?.values.at(-1)?.value;
  return t && value ? { target: t, value } : null;
}

const PERIOD_WORDS: Record<QueryTarget["period"], string> = {
  month: "a month",
  quarter: "a quarter",
  whole: "in all",
};

/** A metric's trend line under its number: the trend request's rows, gaps breaking the line. */
function Spark({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 100 24" className="h-6 w-full" aria-hidden="true" preserveAspectRatio="none">
      <path
        d={path}
        fill="none"
        stroke="var(--chart-line)"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** The target in force for a metric, in words. */
function TargetLine({
  target,
  metric,
  ctx,
}: {
  target: NonNullable<ReturnType<typeof targetFor>>;
  metric: MetricInfo;
  ctx: ViewContext;
}) {
  return (
    <span className="text-xs text-text-2">
      Target{" "}
      <span className="tabular font-mono">
        {formatValue(target.value, {
          unit: metric.unit,
          currency: ctx.currency,
          locale: ctx.locale,
        })}
      </span>{" "}
      {PERIOD_WORDS[target.target.period]}
      {target.target.visibility === "internal" ? " (internal)" : ""}
    </span>
  );
}

/**
 * One number as its own tile, no card around it: its name (the title, when set), the number in
 * mono, its change in words, then the days it covers, its trend line and its target. A tall row
 * stretches the tile.
 */
function Scorecard({
  module,
  response,
  spark,
  ctx,
  title,
  range,
  compared,
}: {
  module: ScorecardModule;
  response: QueryResponse;
  spark: Answer | undefined;
  ctx: ViewContext;
  title: string;
  range: { from: string; to: string };
  compared: boolean;
}) {
  const key = module.metrics[0] ?? "";
  const m = metricInfo(key, module.directions, ctx.metrics);
  const removed = removedOf(response);
  const main = response.rows[0];
  const before = response.compare_rows?.[0];
  const target = module.targets ? targetFor(response.targets, key) : null;
  const path = spark?.ok ? sparkPaths(spark.response.rows.map((r) => r.values[key] ?? null)) : null;
  const unbound = response.meta.warnings.some(
    (w) => w.code === "unbound_metric" && w.metric === key,
  );
  return (
    <section aria-label={title} className="flex h-full min-w-0 flex-col break-inside-avoid">
      <KpiTile
        label={title}
        blend={m.blend}
        unit={m.unit}
        direction={m.direction}
        value={main?.values[key] ?? null}
        previous={before ? (before.values[key] ?? null) : undefined}
        unavailable={unbound}
        removed={main ? removedFor(removed, main.to) : undefined}
        previousRemoved={before ? comparedRemovedFor(removed, before.to) : undefined}
        noChange={changeCaveat(removed, main, before)}
        currency={ctx.currency}
        locale={ctx.locale}
        approximateNote={isApproximate(key) ? APPROXIMATE_NOTE : undefined}
        selected={false}
        fitToTile
        className="h-full"
      >
        {module.subtitle ? <span className="text-xs text-muted">{module.subtitle}</span> : null}
        {path ? <Spark path={path} /> : null}
        {target ? <TargetLine target={target} metric={m} ctx={ctx} /> : null}
        {m.blend ? (
          <BlendParts
            blend={m}
            parts={blendPartsOf(response, key)}
            rows={[{ label: m.label, parts: main?.parts?.[key] ?? {} }]}
            ctx={ctx}
          />
        ) : null}
        {/* What any data module says: days not synced yet, a missing rate, retention. */}
        <Notices response={response} ctx={ctx} to={range.to} />
        <span className="mt-auto text-xs text-muted">
          {formatDays(range.from, range.to, ctx.locale)}
          {compared && response.meta.compare_range
            ? ` · vs ${formatDays(response.meta.compare_range.from, response.meta.compare_range.to, ctx.locale)}`
            : null}
        </span>
      </KpiTile>
    </section>
  );
}

function Kpis({
  module,
  response,
  spark,
  ctx,
}: {
  module: KpisModule | ScorecardModule;
  response: QueryResponse;
  spark: Answer | undefined;
  ctx: ViewContext;
}) {
  const values = response.rows[0]?.values ?? {};
  const before = response.compare_rows?.[0]?.values;
  const removed = removedOf(response);
  const mainTo = response.rows[0]?.to;
  const compareTo = response.compare_rows?.[0]?.to;
  const unbound = new Set(
    response.meta.warnings.flatMap((w) => (w.code === "unbound_metric" ? [w.metric] : [])),
  );
  const trend = spark?.ok ? spark.response.rows : null;
  return (
    // Tiles by the card's width, not the screen's: at least 9rem (a whole narrow card when it's
    // less) and at least a quarter of the row, so a sixth-wide card holds one, a phone two, and a
    // full-width card four, as before.
    <div className="grid grid-cols-[repeat(auto-fill,minmax(max(min(100%,9rem),calc(25%-0.5rem)),1fr))] gap-2.5">
      {module.metrics.map((key) => {
        const m = metricInfo(key, module.directions, ctx.metrics);
        const target = module.targets ? targetFor(response.targets, key) : null;
        const path = trend ? sparkPaths(trend.map((r) => r.values[key] ?? null)) : null;
        // The trend line and target go inside the tile, as a scorecard's do: beside it they
        // read as part of the next tile.
        return (
          <KpiTile
            key={key}
            label={m.label}
            blend={m.blend}
            unit={m.unit}
            direction={m.direction}
            value={values[key] ?? null}
            previous={before ? (before[key] ?? null) : undefined}
            unavailable={unbound.has(key)}
            removed={mainTo ? removedFor(removed, mainTo) : undefined}
            previousRemoved={compareTo ? comparedRemovedFor(removed, compareTo) : undefined}
            noChange={changeCaveat(removed, response.rows[0], response.compare_rows?.[0])}
            currency={ctx.currency}
            locale={ctx.locale}
            approximateNote={isApproximate(key) ? APPROXIMATE_NOTE : undefined}
            selected={false}
            fitToTile
          >
            {path ? <Spark path={path} /> : null}
            {target ? <TargetLine target={target} metric={m} ctx={ctx} /> : null}
            {m.blend ? (
              <BlendParts
                blend={m}
                parts={blendPartsOf(response, key)}
                rows={[{ label: m.label, parts: response.rows[0]?.parts?.[key] ?? {} }]}
                ctx={ctx}
              />
            ) : null}
          </KpiTile>
        );
      })}
    </div>
  );
}

function Chart({
  module,
  response,
  ctx,
  title,
  range,
}: {
  module: ChartModule;
  response: QueryResponse;
  ctx: ViewContext;
  title: string;
  /** The module's days, to say when data retention removed them. */
  range: { from: string; to: string };
}) {
  if (module.breakdown) {
    const key = module.metrics[0] ?? "";
    const m = metricInfo(key, module.directions, ctx.metrics);
    if (module.chart === "map") {
      const { places, unplaced, blank } = mapPlaces(response, module.breakdown, key);
      return (
        <PlaceMap
          byRegion={module.breakdown === "geo.region"}
          places={places}
          unplaced={unplaced}
          blank={blank}
          metric={m}
          ctx={ctx}
          title={title}
          empty={removedFor(removedOf(response), range.to)}
          noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
        />
      );
    }
    if (module.chart === "pie" && canShare(key)) {
      const { slices, left } = donutSlices(response, module.breakdown, key, module.limit);
      return (
        <Pie
          slices={slices}
          left={left}
          metric={m}
          ctx={ctx}
          title={title}
          empty={removedFor(removedOf(response), range.to)}
          noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
        />
      );
    }
    if (module.chart === "bar" && (module.metrics.length > 1 || module.vertical)) {
      return (
        <BreakdownBars
          module={module}
          breakdown={module.breakdown}
          response={response}
          ctx={ctx}
          title={title}
          empty={removedFor(removedOf(response), range.to)}
          noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
        />
      );
    }
    if (module.chart === "donut") {
      const shares = canShare(key);
      if (shares) {
        const { slices, left } = donutSlices(response, module.breakdown, key, module.limit);
        return (
          <Donut
            slices={slices}
            left={left}
            metric={m}
            ctx={ctx}
            title={title}
            empty={removedFor(removedOf(response), range.to)}
            noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
          />
        );
      }
    }
    const { bars, more } = breakdownBars(response, module.breakdown, key, module.limit);
    return (
      <Bars
        bars={bars}
        more={more}
        metric={m}
        ctx={ctx}
        title={title}
        empty={removedFor(removedOf(response), range.to)}
        noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
      />
    );
  }
  if (module.chart === "funnel") {
    return (
      <Funnel
        steps={funnelSteps(response, module.metrics, module.directions, ctx.metrics)}
        ctx={ctx}
        title={title}
        directions={module.directions}
        empty={removedFor(removedOf(response), range.to)}
        noChange={changeCaveat(removedOf(response), range, response.meta.compare_range)}
      />
    );
  }
  const labels = response.rows.map((r) => periodLabel(r, ctx.locale));
  if (module.chart === "combo") {
    return <Combo module={module} response={response} ctx={ctx} title={title} labels={labels} />;
  }
  // A donut is only by a breakdown; the schema refuses one over time.
  const kind =
    module.chart === "donut" || module.chart === "pie" || module.chart === "map"
      ? "bar"
      : module.chart;
  // The line stops where the data does, so the legend names the days drawn, as its compared days
  // are those days shifted.
  const complete = response.meta.complete_through;
  const drawnTo = complete < range.to && complete >= range.from ? complete : range.to;
  const compareLabels = response.compare_rows?.map((r) => periodLabel(r, ctx.locale));
  // A module taller than a row grows its charts to fill it, on a wide screen.
  const tall = (module.height ?? 1) > 1;
  // One chart per metric: metrics in different units never share an axis.
  return (
    <div className={cn("flex flex-col gap-3", tall && "sm:flex-1")}>
      <div
        className={cn(
          "grid gap-4",
          module.metrics.length > 1 && "lg:grid-cols-2",
          tall && "sm:flex-1",
        )}
      >
        {module.metrics.map((key) => {
          const m = metricInfo(key, module.directions, ctx.metrics);
          return (
            <figure key={key} className="flex min-w-0 flex-col gap-1">
              {module.metrics.length > 1 ? (
                <figcaption className="text-xs text-text-2">{m.label}</figcaption>
              ) : null}
              <ChartLegend
                kind={kind}
                shown={formatDays(range.from, drawnTo, ctx.locale)}
                compared={
                  response.meta.compare_range
                    ? formatDays(
                        response.meta.compare_range.from,
                        response.meta.compare_range.to,
                        ctx.locale,
                      )
                    : undefined
                }
              />
              <LineChart
                // Size-contained, so the height it last drew at never props its rows open.
                className={cn(
                  "h-48 w-full sm:h-56",
                  tall && "sm:h-auto sm:min-h-56 sm:flex-1 sm:[contain:size]",
                )}
                kind={kind}
                label={`${m.label}, ${title}.`}
                name={m.label}
                approximate={isApproximate(key)}
                labels={labels}
                values={response.rows.map((r) => r.values[key] ?? null)}
                compare={response.compare_rows?.map((r) => r.values[key] ?? null)}
                emptyLabels={response.rows.map((r) => removedFor(removedOf(response), r.to))}
                compareEmptyLabels={response.compare_rows?.map((r) =>
                  removedFor(removedOf(response), r.to),
                )}
                compareLabels={compareLabels}
                compareName="Compared"
                unit={m.unit}
                currency={ctx.currency}
                locale={ctx.locale}
              />
            </figure>
          );
        })}
      </div>
      <DataTable
        caption={`${title}, as a table`}
        head={["Period", ...module.metrics.map((k) => metricInfo(k, undefined, ctx.metrics).label)]}
        rows={response.rows.map((r, i) => [
          labels[i] ?? r.from,
          ...module.metrics.map(
            (k) =>
              formatValue(r.values[k] ?? null, {
                unit: metricInfo(k, undefined, ctx.metrics).unit,
                currency: ctx.currency,
                locale: ctx.locale,
                approximate: isApproximate(k),
              }) ?? emptyLabel(removedOf(response), r.to),
          ),
        ])}
      />
    </div>
  );
}

/**
 * Bars and lines over time on one chart, each metric in its `--viz-N` color, on one axis per unit
 * (two at most). The compared period is a dashed line for each line; bars aren't compared.
 */
function Combo({
  module,
  response,
  ctx,
  title,
  labels,
}: {
  module: ChartModule;
  response: QueryResponse;
  ctx: ViewContext;
  title: string;
  labels: string[];
}) {
  const { parts, left, axes } = comboParts(module, ctx.metrics);
  const compared = response.compare_rows;
  const series = parts.map((p) => ({
    name: p.label,
    draw: p.draw,
    unit: p.unit,
    approximate: isApproximate(p.key),
    values: response.rows.map((r) => r.values[p.key] ?? null),
    compare:
      compared && p.draw === "line" ? compared.map((r) => r.values[p.key] ?? null) : undefined,
  }));
  const range = response.meta.compare_range;
  const tall = (module.height ?? 1) > 1;
  const describe = parts
    .map((p) => `${p.label} as ${p.draw === "bar" ? "bars" : "a line"}`)
    .join(", ");
  return (
    <div className={cn("flex flex-col gap-3", tall && "sm:flex-1")}>
      <SeriesLegend
        items={parts.map((p) => ({
          name: p.label,
          draw: p.draw,
          note: axes.length > 1 && p.unit === axes[1] ? "(right axis)" : undefined,
        }))}
        compared={
          range && parts.some((p) => p.draw === "line")
            ? formatDays(range.from, range.to, ctx.locale)
            : undefined
        }
      />
      <ComboChart
        className={cn(
          "h-56 w-full sm:h-64",
          tall && "sm:h-auto sm:min-h-64 sm:flex-1 sm:[contain:size]",
        )}
        label={`${title}: ${describe}.`}
        labels={labels}
        compareLabels={compared?.map((r) => periodLabel(r, ctx.locale))}
        series={series}
        currency={ctx.currency}
        locale={ctx.locale}
      />
      {left.length > 0 ? (
        <p className="text-xs text-text-2">
          {left.map((m) => m.label).join(", ")} {left.length > 1 ? "aren't" : "isn't"} drawn: a
          chart has at most two units, one per axis. The table has every metric.
        </p>
      ) : null}
      <DataTable
        caption={`${title}, as a table`}
        head={["Period", ...module.metrics.map((k) => metricInfo(k, undefined, ctx.metrics).label)]}
        rows={response.rows.map((r, i) => [
          labels[i] ?? r.from,
          ...module.metrics.map(
            (k) =>
              formatValue(r.values[k] ?? null, {
                unit: metricInfo(k, undefined, ctx.metrics).unit,
                currency: ctx.currency,
                locale: ctx.locale,
                approximate: isApproximate(k),
              }) ?? emptyLabel(removedOf(response), r.to),
          ),
        ])}
      />
    </div>
  );
}

/** The chart's numbers for screen readers and anyone who wants them: a table, folded away. */
function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <details className="text-xs text-text-2 print:hidden">
      <summary className="cursor-pointer py-1">Show as a table</summary>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
        <table className="w-full text-left">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th
                  key={h}
                  scope="col"
                  className={cn("py-1 font-medium", i > 0 && "pl-2 text-right")}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r[0]} className="border-t border-sunken">
                {r.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="py-1 font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="tabular py-1 pl-2 text-right font-mono">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// A donut's slices in one hue, darkest first; "Other" is muted. The legend names every slice, so
// the shades only need to tell neighbors apart.
const SLICE_OPACITY = [1, 0.62, 0.4, 0.28, 0.2, 0.14];

/** Shares of a whole by a breakdown: a server-drawn ring, and a legend with each value and share. */
/**
 * Bars by a breakdown on ECharts: several metrics in one unit side by side or stacked, or one
 * metric as upright columns, each metric in its `--viz-N` color, largest first by the first metric.
 */
function BreakdownBars({
  module,
  breakdown,
  response,
  ctx,
  title,
  empty,
  noChange,
}: {
  module: ChartModule;
  breakdown: string;
  response: QueryResponse;
  ctx: ViewContext;
  title: string;
  empty: string | undefined;
  /** Why there's no change to show, when data retention removed the compared days. */
  noChange: string | undefined;
}) {
  const { parts, left, stacked } = barParts(module, ctx.metrics);
  // Every metric's rows, so the table shows the ones not drawn; the chart draws `parts`.
  const { rows, more } = breakdownRows(response, breakdown, module.metrics, module.limit);
  const compared = response.compare_rows !== undefined && noChange === undefined;
  const change = (k: string, r: (typeof rows)[number]) =>
    compared && r.previous && relativeChange(r.values[k] ?? null, r.previous[k] ?? null) !== null
      ? describeChange(r.values[k], r.previous[k], ctx.locale)
      : null;
  if (rows.length === 0) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const unit = parts[0]?.unit ?? "count";
  const by = dimensionLabel(breakdown, ctx.dimensions);
  const tall = (module.height ?? 1) > 1;
  const fmt = (k: string, v: string | null | undefined) =>
    formatValue(v ?? null, {
      unit: metricInfo(k, undefined, ctx.metrics).unit,
      currency: ctx.currency,
      locale: ctx.locale,
    });
  return (
    <div className={cn("flex flex-col gap-3", tall && "sm:flex-1")}>
      {parts.length > 1 ? (
        <SeriesLegend items={parts.map((p) => ({ name: p.label, draw: "bar" as const }))} />
      ) : null}
      <BreakdownBarChart
        className={cn(
          // Across, a bar per value sets the height; upright, the chart's own.
          module.vertical ? "h-64 w-full" : "w-full",
          tall && "sm:h-auto sm:min-h-64 sm:flex-1 sm:[contain:size]",
        )}
        style={
          module.vertical || tall
            ? undefined
            : {
                height: `${Math.max(160, rows.length * (parts.length > 1 && !stacked ? 30 : 24) + 40)}px`,
              }
        }
        label={`${title}: ${parts.map((p) => p.label).join(" and ")} by ${by.toLowerCase()}${stacked ? ", stacked" : ""}, largest first.`}
        categories={rows.map((r) => r.label)}
        series={parts.map((p) => ({
          name: p.label,
          values: rows.map((r) => r.values[p.key] ?? null),
          changes: rows.map((r) => change(p.key, r)),
        }))}
        unit={unit}
        stacked={stacked}
        vertical={module.vertical}
        currency={ctx.currency}
        locale={ctx.locale}
      />
      {module.stacked && !stacked && parts.length > 1 ? (
        <p className="text-xs text-text-2">
          Side by side, not stacked: a rate or a measure that doesn&apos;t add up can&apos;t be
          stacked.
        </p>
      ) : null}
      {left.length > 0 ? (
        <p className="text-xs text-text-2">
          {left.map((m) => m.label).join(", ")} {left.length > 1 ? "aren't" : "isn't"} drawn: bars
          share one axis, in the first metric&apos;s unit. The table has every metric.
        </p>
      ) : null}
      {more > 0 ? <p className="text-xs text-muted">{more} more not shown.</p> : null}
      {noChange !== undefined && response.compare_rows !== undefined ? (
        <p className="text-xs text-muted">{noChange}</p>
      ) : null}
      <DataTable
        caption={`${title}, as a table`}
        head={[by, ...module.metrics.map((k) => metricInfo(k, undefined, ctx.metrics).label)]}
        rows={rows.map((r) => [
          r.label,
          ...module.metrics.map((k) => {
            const words = change(k, r);
            return `${fmt(k, r.values[k]) ?? "No data"}${words ? `, ${words}` : ""}`;
          }),
        ])}
      />
    </div>
  );
}

/** How many of a map's places it lists under the map, largest first; the table has them all. */
const MAP_LISTED = 5;

/**
 * Places shaded by one metric: US states by region, or the world by country. The largest few are
 * listed under the map with their numbers, and every place is in the table, for screen readers and
 * print. An unknown place can't be drawn, so it's said in words.
 */
function PlaceMap({
  byRegion,
  places,
  unplaced,
  blank,
  metric,
  ctx,
  title,
  empty,
  noChange,
}: {
  byRegion: boolean;
  places: MapPlace[];
  unplaced: ReturnType<typeof mapPlaces>["unplaced"];
  blank: number;
  metric: MetricInfo;
  ctx: ViewContext;
  title: string;
  empty: string | undefined;
  noChange: string | undefined;
}) {
  if (places.length === 0 && !unplaced) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const opts = {
    unit: metric.unit,
    currency: ctx.currency,
    locale: ctx.locale,
    approximate: isApproximate(metric.key),
  };
  const changes = noChange === undefined;
  const change = (b: { amount: string | null; previous?: string | null | undefined }) =>
    b.previous !== undefined && changes
      ? describeChange(b.amount, b.previous ?? null, ctx.locale)
      : undefined;
  const top = places.slice(0, MAP_LISTED);
  const where = byRegion ? "US states" : "countries";
  return (
    <div className="flex flex-col gap-3">
      <MapChart
        className="aspect-[8/5] w-full max-h-96"
        map={byRegion ? US_STATES : WORLD}
        label={`${title}: ${metric.label} by ${byRegion ? "US state" : "country"}. ${
          top.length > 0
            ? `Most: ${top.map((p) => `${p.label} ${formatValue(p.amount, opts) ?? ""}`).join(", ")}.`
            : ""
        }`}
        areas={places.map((p) => ({
          key: p.value,
          label: p.label,
          amount: p.amount,
          change: change(p),
        }))}
        unit={metric.unit}
        currency={ctx.currency}
        locale={ctx.locale}
      />
      {top.length > 0 ? (
        <ol className="flex flex-col gap-1.5" aria-label={`${title}, top ${where}`}>
          {top.map((p, i) => (
            <li key={p.value} className="flex items-baseline gap-2 text-sm">
              <span className="tabular w-4 shrink-0 font-mono text-xs text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{p.label}</span>
              {p.previous !== undefined && changes ? (
                <span className="shrink-0 text-xs text-text-2">
                  {changeWords(p.amount, p.previous ?? null, metric, ctx.locale)}
                </span>
              ) : null}
              <span className="tabular shrink-0 font-mono">{formatValue(p.amount, opts)}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {unplaced ? (
        <p className="text-xs text-text-2">
          {formatValue(unplaced.amount, opts)} with no known {byRegion ? "state" : "country"}{" "}
          isn&rsquo;t on the map.
        </p>
      ) : null}
      {blank > 0 ? (
        <p className="text-xs text-muted">
          {blank} {blank === 1 ? "place has" : "places have"} no data for {metric.label}.
        </p>
      ) : null}
      {noChange !== undefined && places.some((p) => p.previous !== undefined) ? (
        <p className="text-xs text-muted">{noChange}</p>
      ) : null}
      <DataTable
        caption={`${title}, as a table`}
        head={[byRegion ? "State" : "Country", metric.label]}
        rows={[...places, ...(unplaced ? [unplaced] : [])].map((p) => [
          p.label,
          formatValue(p.amount, opts) ?? "",
        ])}
      />
    </div>
  );
}

/**
 * A full pie of shares by a breakdown on ECharts, each slice in its `--viz-N` color with its share
 * written on it, and a legend beside it (below on a phone) with each value, its change and share.
 */
function Pie({
  slices,
  left,
  metric,
  ctx,
  title,
  empty,
  noChange,
}: {
  slices: Slice[];
  left: number;
  metric: MetricInfo;
  ctx: ViewContext;
  title: string;
  empty: string | undefined;
  noChange: string | undefined;
}) {
  if (slices.length === 0) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const opts = {
    unit: metric.unit,
    currency: ctx.currency,
    locale: ctx.locale,
    approximate: isApproximate(metric.key),
  };
  const percent = (share: number) =>
    new Intl.NumberFormat(ctx.locale, {
      style: "percent",
      maximumFractionDigits: share < 0.1 ? 1 : 0,
    }).format(share);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <PieChart
        className="size-48 shrink-0"
        label={`${title}: ${slices.map((s) => `${s.label} ${percent(s.share)}`).join(", ")}.`}
        slices={slices}
        unit={metric.unit}
        currency={ctx.currency}
        locale={ctx.locale}
      />
      <div className="flex w-full max-w-md min-w-0 flex-col gap-2">
        <ul className="flex flex-col gap-2" aria-label={`${title}, shares`}>
          {slices.map((s, i) => (
            <li
              key={`${s.other ? "__other" : s.label}-${i}`}
              className="flex items-baseline gap-2 text-sm"
            >
              <span
                className="size-2.5 shrink-0 translate-y-px rounded-sm [print-color-adjust:exact]"
                style={{ background: s.other ? "var(--muted)" : `var(--viz-${(i % 6) + 1})` }}
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{s.label}</span>
                {s.previous !== undefined && noChange === undefined ? (
                  <span className="text-xs text-text-2">
                    {changeWords(s.amount, s.previous, metric, ctx.locale)}
                  </span>
                ) : null}
              </span>
              <span className="tabular shrink-0 font-mono text-text-2">
                {formatValue(s.amount, opts)}
              </span>
              <span className="tabular w-12 shrink-0 text-right font-mono font-medium">
                {percent(s.share)}
              </span>
            </li>
          ))}
        </ul>
        {noChange !== undefined && slices.some((s) => s.previous !== undefined) ? (
          <p className="text-xs text-muted">{noChange}</p>
        ) : null}
        {left > 0 ? (
          <p className="text-xs text-muted">
            {left === 1 ? "1 value" : `${left} values`} at zero or below, or with no data, not
            shown.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Donut({
  slices,
  left,
  metric,
  ctx,
  title,
  empty,
  noChange,
}: {
  slices: Slice[];
  left: number;
  metric: MetricInfo;
  ctx: ViewContext;
  title: string;
  empty: string | undefined;
  /** Said once instead of each value's change when either period is partly removed. */
  noChange: string | undefined;
}) {
  if (slices.length === 0) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const opts = {
    unit: metric.unit,
    currency: ctx.currency,
    locale: ctx.locale,
    approximate: isApproximate(metric.key),
  };
  const percent = (share: number) =>
    new Intl.NumberFormat(ctx.locale, {
      style: "percent",
      maximumFractionDigits: share < 0.1 ? 1 : 0,
    }).format(share);
  const r = 40;
  const round = 2 * Math.PI * r;
  // A hairline gap between slices, unless one slice is the whole ring.
  const gap = slices.length > 1 ? 0.8 : 0;
  let start = 0;
  const color = (s: Slice, i: number) =>
    s.other
      ? { stroke: "var(--muted)", opacity: 0.5 }
      : { stroke: "var(--chart-line)", opacity: SLICE_OPACITY[i] ?? 0.14 };
  return (
    // Beside its ring only where its own card is wide enough (a donut in a third stacks).
    <div className="@container">
      <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-start">
        <svg
          viewBox="0 0 100 100"
          className="size-36 shrink-0 -rotate-90 [print-color-adjust:exact]"
          role="img"
          aria-label={`${title}: ${slices.map((s) => `${s.label} ${percent(s.share)}`).join(", ")}.`}
        >
          {slices.map((s, i) => {
            const length = Math.max(0, s.share * round - gap);
            const offset = -start;
            start += s.share * round;
            const { stroke, opacity } = color(s, i);
            return (
              <circle
                key={`${s.other ? "__other" : s.label}-${i}`}
                cx="50"
                cy="50"
                r={r}
                fill="none"
                stroke={stroke}
                strokeOpacity={opacity}
                strokeWidth="16"
                strokeDasharray={`${length.toFixed(2)} ${(round - length).toFixed(2)}`}
                strokeDashoffset={offset.toFixed(2)}
              />
            );
          })}
        </svg>
        <div className="flex w-full min-w-0 flex-col gap-2 @md:max-w-md">
          <ul className="flex flex-col gap-1.5" aria-label={`${title}, shares`}>
            {slices.map((s, i) => {
              const { stroke, opacity } = color(s, i);
              return (
                <li
                  key={`${s.other ? "__other" : s.label}-${i}`}
                  className="flex items-baseline gap-2 text-sm"
                >
                  <span
                    className="size-2.5 shrink-0 translate-y-px rounded-sm [print-color-adjust:exact]"
                    style={{ background: stroke, opacity }}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{s.label}</span>
                    {s.previous !== undefined && noChange === undefined ? (
                      <span className="text-xs text-text-2">
                        {changeWords(s.amount, s.previous, metric, ctx.locale)}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular shrink-0 font-mono text-text-2">
                    {formatValue(s.amount, opts)}
                  </span>
                  <span className="tabular w-12 shrink-0 text-right font-mono font-medium">
                    {percent(s.share)}
                  </span>
                </li>
              );
            })}
          </ul>
          {noChange !== undefined && slices.some((s) => s.previous !== undefined) ? (
            <p className="text-xs text-muted">{noChange}</p>
          ) : null}
          {left > 0 ? (
            <p className="text-xs text-muted">
              {left === 1 ? "1 value" : `${left} values`} at zero or below, or with no data, not
              shown.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Steps of a funnel: each step's total, a bar against the widest, and its share of the step before. */
function Funnel({
  steps,
  ctx,
  title,
  directions,
  empty,
  noChange,
}: {
  steps: Step[];
  ctx: ViewContext;
  title: string;
  directions: ChartModule["directions"];
  empty: string | undefined;
  noChange: string | undefined;
}) {
  if (steps.every((s) => s.amount === null)) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const percent = (rate: number) =>
    new Intl.NumberFormat(ctx.locale, {
      style: "percent",
      maximumFractionDigits: rate < 0.1 ? 2 : 1,
    }).format(rate);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-3" aria-label={title}>
        {steps.map((s, i) => {
          const m = metricInfo(s.key, directions, ctx.metrics);
          const opts = {
            unit: m.unit,
            currency: ctx.currency,
            locale: ctx.locale,
            approximate: isApproximate(m.key),
          };
          const before = steps[i - 1];
          // A share is only ever of the same source's step, so it's named without the source.
          const of = before ? inSentence(metricInfo(before.key, directions, ctx.metrics).name) : "";
          return (
            <li key={s.key} className="flex flex-col gap-1">
              {before ? (
                <span className="text-xs text-text-2">
                  {s.across ? (
                    // ADR 0042: one source is never divided by another.
                    <>
                      No share between sources ({s.across.from}, then {s.across.to})
                    </>
                  ) : s.rate === null ? (
                    <>No rate from {of}</>
                  ) : (
                    <>
                      <span className="tabular font-mono font-medium text-text">
                        {percent(s.rate)}
                      </span>{" "}
                      of {of}
                    </>
                  )}
                </span>
              ) : null}
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{s.label}</span>
                <span className="tabular shrink-0 font-mono">
                  {formatValue(s.amount, opts) ?? <span className="text-muted">No data</span>}
                  {s.previous !== undefined && noChange === undefined ? (
                    <span className="ml-2 text-xs text-text-2">
                      {changeWords(s.amount, s.previous, m, ctx.locale)}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="flex h-3 justify-center rounded-sm bg-sunken" aria-hidden="true">
                <span
                  className="block h-3 rounded-sm bg-(--chart-line) [print-color-adjust:exact]"
                  // A step above zero keeps a sliver (6 px), so a narrow one still shows.
                  style={{ width: s.width > 0 ? `max(6px, ${(s.width * 100).toFixed(1)}%)` : 0 }}
                />
              </span>
            </li>
          );
        })}
      </ol>
      {noChange !== undefined && steps.some((s) => s.previous !== undefined) ? (
        <p className="text-xs text-muted">{noChange}</p>
      ) : null}
    </div>
  );
}

function Bars({
  bars,
  more,
  metric,
  ctx,
  title,
  empty,
  noChange,
}: {
  bars: ReturnType<typeof breakdownBars>["bars"];
  more: number;
  metric: MetricInfo;
  ctx: ViewContext;
  title: string;
  /** Said instead of "No data in these days." when data retention removed them all. */
  empty: string | undefined;
  /** Said once instead of each bar's change when either period is partly removed. */
  noChange: string | undefined;
}) {
  if (bars.length === 0) {
    return <p className="text-sm text-text-2">{empty ?? "No data in these days."}</p>;
  }
  const max = Math.max(0, ...bars.map((b) => (b.amount === null ? 0 : Number(b.amount))));
  const opts = {
    unit: metric.unit,
    currency: ctx.currency,
    locale: ctx.locale,
    approximate: isApproximate(metric.key),
  };
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2" aria-label={title}>
        {bars.map((b, i) => {
          const amount = b.amount === null ? null : Number(b.amount);
          const width = amount !== null && amount > 0 && max > 0 ? (amount / max) * 100 : 0;
          return (
            <li key={`${b.value ?? ""}-${i}`} className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{b.label}</span>
                <span className="tabular shrink-0 font-mono">
                  {formatValue(b.amount, opts) ?? <span className="text-muted">No data</span>}
                  {b.previous !== undefined && noChange === undefined ? (
                    <span className="ml-2 text-xs text-text-2">
                      {changeWords(b.amount, b.previous, metric, ctx.locale)}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="h-2 rounded-full bg-sunken" aria-hidden="true">
                <span
                  className="block h-2 rounded-full bg-(--chart-line)"
                  style={{ width: `${width.toFixed(1)}%` }}
                />
              </span>
            </li>
          );
        })}
      </ul>
      {noChange !== undefined && bars.some((b) => b.previous !== undefined) ? (
        <p className="text-xs text-muted">{noChange}</p>
      ) : null}
      {more > 0 ? <p className="text-xs text-muted">{more} more not shown.</p> : null}
    </div>
  );
}

function changeWords(
  value: string | null,
  previous: string | null,
  metric: MetricInfo,
  locale: string | undefined,
): ReactNode {
  const change = relativeChange(value, previous);
  if (change === null) return null;
  const tone = changeTone(change, metric.direction);
  const word =
    tone === "same"
      ? "no change"
      : tone === "neutral"
        ? change > 0
          ? "up"
          : "down"
        : tone === "better"
          ? "better"
          : "worse";
  const color = {
    better: "text-success",
    worse: "text-danger",
    same: "text-muted",
    neutral: "text-text-2",
  }[tone];
  return (
    <span className={color}>
      {formatChange(change, locale)} {word}
    </span>
  );
}

function periodLabel(row: Pick<QueryRow, "from" | "to">, locale: string | undefined): string {
  return row.from === row.to ? formatDay(row.from, locale) : formatDays(row.from, row.to, locale);
}

/**
 * A pivot: a row per breakdown value, a column per period and one for the row's total, for one
 * metric, with a totals row when asked. The first column stays put while the rest scroll.
 */
function Pivot({
  module,
  main,
  cells,
  totals,
  columnTotals,
  ctx,
  title,
  to,
}: {
  module: TableModule;
  main: QueryResponse;
  cells: Answer | undefined;
  totals: Answer | undefined;
  columnTotals: Answer | undefined;
  ctx: ViewContext;
  title: string;
  to: string;
}) {
  if (!cells?.ok) {
    return <p className="text-sm text-text-2">The columns couldn't be worked out. Try again.</p>;
  }
  const grid = pivotGrid(module, main, cells.response, (r) => periodLabel(r, ctx.locale), {
    whole: totals?.ok ? totals.response : undefined,
    columns: columnTotals?.ok ? columnTotals.response : undefined,
  });
  const m = metricInfo(module.metrics[0] ?? "", module.directions, ctx.metrics);
  const cell = (v: string | null) =>
    formatValue(v, {
      unit: m.unit,
      currency: ctx.currency,
      locale: ctx.locale,
      ...tableNumbers(module, m.key),
      approximate: isApproximate(m.key),
    }) ?? "–";
  const first =
    module.labels?.label ??
    ("breakdown" in module.rows ? dimensionLabel(module.rows.breakdown, ctx.dimensions) : "");
  // Shaded against the largest cell shown, in the metric's color; the totals aren't shaded.
  const max = module.shading
    ? (columnMax(
        grid.rows.flatMap((r) => r.cells.map((v) => ({ values: { v } }))),
        ["v"],
      ).v ?? 0)
    : 0;
  // Printed, nothing scrolls: cells may wrap and the type is smaller, so the grid fits the page.
  const num = "tabular py-2 pl-3 text-right font-mono whitespace-nowrap print:whitespace-normal";
  const sticky = "sticky left-0 z-10 bg-surface pr-3 print:static";
  return (
    <div className="flex flex-col gap-2">
      <p
        className="text-xs text-text-2"
        title={isApproximate(m.key) ? APPROXIMATE_NOTE : undefined}
      >
        {module.labels?.[m.key] ?? m.label}
      </p>
      {/* Focusable so it can scroll sideways from the keyboard on a phone. */}
      <div
        className="overflow-x-auto print:overflow-visible"
        tabIndex={0}
        role="region"
        aria-label={title}
      >
        <table className="w-full text-left text-[13px] sm:text-sm print:text-[10px]">
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className={cn("py-2 font-medium", sticky)}>
                {first}
              </th>
              {grid.columns.map((c) => (
                <th
                  key={c.from}
                  scope="col"
                  className="py-2 pl-3 text-right font-medium whitespace-nowrap print:whitespace-normal"
                >
                  {c.label}
                </th>
              ))}
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {grid.rows.length === 0 ? (
              <tr>
                <td colSpan={grid.columns.length + 2} className="py-3 text-text-2">
                  {removedFor(removedOf(main), to) ?? "No data in these days."}
                </td>
              </tr>
            ) : (
              grid.rows.map((row) => (
                <tr key={row.key} className="border-t border-sunken align-top">
                  <th scope="row" className={cn("max-w-56 py-2 font-normal break-words", sticky)}>
                    {row.label}
                  </th>
                  {row.cells.map((v, i) => (
                    <td
                      key={grid.columns[i]?.from ?? i}
                      className={num}
                      style={module.shading ? { background: shade(v, max, 0) } : undefined}
                    >
                      {cell(v)}
                    </td>
                  ))}
                  <td className={cn(num, "font-medium")}>{cell(row.total)}</td>
                </tr>
              ))
            )}
          </tbody>
          {grid.totals ? (
            <tfoot>
              <tr className="border-t-2 border-border font-medium">
                <th scope="row" className={cn("py-2", sticky)}>
                  Total
                </th>
                {grid.totals.cells.map((v, i) => (
                  <td key={grid.columns[i]?.from ?? i} className={num}>
                    {cell(v)}
                  </td>
                ))}
                <td className={num}>{cell(grid.totals.total)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {grid.more > 0 ? (
        <p className="text-xs text-muted">{grid.more} more rows not shown.</p>
      ) : null}
    </div>
  );
}

function Table({
  module,
  response,
  totals,
  ctx,
  title,
  to,
}: {
  module: TableModule;
  response: QueryResponse;
  totals: Answer | undefined;
  ctx: ViewContext;
  title: string;
  /** The module's last day, to say when data retention removed all of its days. */
  to: string;
}) {
  const removed = removedOf(response);
  const { lines, more } = tableLines(module, response, (r) => periodLabel(r, ctx.locale));
  const metrics = module.metrics.map((k) => metricInfo(k, module.directions, ctx.metrics));
  const compared = response.compare_rows !== undefined;
  // The change in its own column after each metric, or under each value.
  const changeColumns = compared && module.change_columns === true;
  const total = totals?.ok ? totals.response : null;
  const first =
    module.labels?.label ??
    ("breakdown" in module.rows ? dimensionLabel(module.rows.breakdown, ctx.dimensions) : "Period");
  const name = (m: MetricInfo) => module.labels?.[m.key] ?? m.label;
  const opts = (m: MetricInfo) => ({
    unit: m.unit,
    currency: ctx.currency,
    locale: ctx.locale,
    ...tableNumbers(module, m.key),
    approximate: isApproximate(m.key),
  });
  const cell = (m: MetricInfo, v: string | null | undefined) =>
    formatValue(v ?? null, opts(m)) ?? "–";
  const change = (m: MetricInfo, v: string | null | undefined, then: string | null | undefined) =>
    (module.change_as === "difference"
      ? differenceWords(v, then, opts(m))
      : relativeChange(v ?? null, then ?? null) === null
        ? null
        : describeChange(v, then, ctx.locale)) ?? "–";
  const max = module.shading ? columnMax(lines, module.metrics) : {};
  const columns = metrics.length * (changeColumns ? 2 : 1);
  return (
    <div className="flex flex-col gap-2">
      {/* Focusable so it can scroll sideways from the keyboard on a phone; relative, so a column's screen-reader-only text stays inside it. */}
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full text-left text-[13px] sm:text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-2 font-medium">
                {first}
              </th>
              {metrics.map((m) => (
                <Fragment key={m.key}>
                  <th
                    scope="col"
                    className="py-2 pl-3 text-right font-medium whitespace-nowrap"
                    title={isApproximate(m.key) ? APPROXIMATE_NOTE : undefined}
                  >
                    {name(m)}
                    {m.blend ? (
                      <>
                        {" "}
                        <Badge className="ml-1 px-1.5 py-0 align-[1px] text-[11px]">Blend</Badge>
                      </>
                    ) : null}
                  </th>
                  {changeColumns ? (
                    <th scope="col" className="py-2 pl-3 text-right font-medium whitespace-nowrap">
                      <span className="sr-only">{name(m)} </span>
                      {module.change_as === "difference" ? "Change" : "% change"}
                    </th>
                  ) : null}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={columns + 1} className="py-3 text-text-2">
                  {removedFor(removed, to) ?? "No data in these days."}
                </td>
              </tr>
            ) : (
              lines.map((line) => {
                // A row data retention removed says so once, not in every cell (ADR 0025).
                const gone =
                  removedFor(removed, line.to) !== undefined &&
                  metrics.every((m) => (line.values[m.key] ?? null) === null);
                const caveat = compared
                  ? changeCaveat(removed, line, line.previousDays)
                  : undefined;
                return (
                  <tr key={line.key} className="border-t border-sunken align-top">
                    <th scope="row" className="max-w-56 py-2 font-normal break-words">
                      {line.label}
                      {caveat ? <span className="block text-xs text-muted">{caveat}</span> : null}
                    </th>
                    {gone ? (
                      <td colSpan={columns} className="py-2 pl-3 text-right">
                        <EmptyValue removed={removed} to={line.to} />
                      </td>
                    ) : (
                      metrics.map((m, i) => (
                        <Fragment key={m.key}>
                          <td
                            className="tabular py-2 pl-3 text-right font-mono whitespace-nowrap"
                            style={
                              module.shading
                                ? { background: shade(line.values[m.key], max[m.key] ?? 0, i) }
                                : undefined
                            }
                          >
                            {cell(m, line.values[m.key])}
                            {compared && !changeColumns && caveat === undefined ? (
                              <span className="block text-xs text-text-2">
                                {describeChange(
                                  line.values[m.key],
                                  line.previous?.[m.key],
                                  ctx.locale,
                                )}
                              </span>
                            ) : null}
                          </td>
                          {changeColumns ? (
                            <td className="tabular py-2 pl-3 text-right text-xs whitespace-nowrap text-text-2">
                              {caveat === undefined
                                ? change(m, line.values[m.key], line.previous?.[m.key])
                                : "–"}
                            </td>
                          ) : null}
                        </Fragment>
                      ))
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
          {total ? (
            <tfoot>
              <tr className="border-t-2 border-border font-medium">
                <th scope="row" className="py-2">
                  Total
                </th>
                {metrics.map((m) => (
                  <Fragment key={m.key}>
                    <td className="tabular py-2 pl-3 text-right font-mono whitespace-nowrap">
                      {cell(m, total.rows[0]?.values[m.key])}
                    </td>
                    {changeColumns ? (
                      <td className="tabular py-2 pl-3 text-right text-xs whitespace-nowrap text-text-2">
                        {change(
                          m,
                          total.rows[0]?.values[m.key],
                          total.compare_rows?.[0]?.values[m.key],
                        )}
                      </td>
                    ) : null}
                  </Fragment>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {more > 0 ? <p className="text-xs text-muted">{more} more rows not shown.</p> : null}
    </div>
  );
}
