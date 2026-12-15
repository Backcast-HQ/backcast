"use client";

import {
  isMapBreakdown,
  MAX_DONUT_SLICES,
  OVER_TIME_KINDS,
  COMPARES,
  GRANULARITIES,
  HEIGHTS,
  MAX_SUBTITLE,
  Module,
  PERIODS,
  RANGE_LABELS,
  RANGE_PRESETS,
  type ChartKind,
  type Height,
  type Compare,
  type Control,
  type ModuleGranularity,
  type ModuleType,
  type RangePreset,
  type Width,
} from "@backcast/reporting";
import { Alert, Button, Field, Input, Select, type ValueUnit } from "@backcast/ui";
import { useEffect, useId, useState, type ReactNode } from "react";
import { funnelCrossings } from "../../lib/funnel-sources.ts";
import { inSentence } from "../../lib/labels.ts";
import { HEIGHT_LABELS, WIDTH_LABELS } from "./module-layout.ts";
import { Check } from "./editor-controls.tsx";
import { TableOptions } from "./table-options.tsx";

export interface MetricOption {
  key: string;
  label: string;
  /** Custom metrics come from the brand's sheets and CSV files. */
  custom: boolean;
  /** The catalog's unit; a custom metric's is a count. */
  unit?: ValueUnit | undefined;
  /**
   * With sourced metrics (ADR 0042): the source it's listed under ("Meta Ads", a sheet's name), or
   * "Blends" for a team's blend. The picker lists one group per source, then the blends.
   */
  group?: string | undefined;
  /** A team's blend of sources: its name carries the blend mark. */
  blend?: boolean | undefined;
}
export interface Choice {
  key: string;
  label: string;
}

export const TYPE_LABELS: Record<ModuleType, string> = {
  kpis: "Key numbers",
  scorecard: "Scorecard",
  chart: "Chart",
  table: "Table",
  targets: "Targets",
  text: "Text",
  column: "Column",
};
export const TYPE_HELP: Record<ModuleType, string> = {
  kpis: "Up to 8 numbers, each with its change and target.",
  scorecard: "One number on its own tile, with its change, trend and target.",
  chart:
    "Up to 4 metrics over time or by platform, campaign or a field, as bars or shares, or one on a map by country or state.",
  table: "Metrics by platform, campaign, a field, or by day, week or month.",
  targets: "The targets of the engagements that ran in the dates shown.",
  text: "A heading and paragraphs you write.",
  column: "A column of its own: modules stack inside its width, beside the rest of the page.",
};
const CHART_LABELS: Record<ChartKind, string> = {
  line: "Line",
  area: "Area",
  bar: "Bars",
  combo: "Combo (bars and lines)",
  donut: "Donut (shares)",
  pie: "Pie (shares)",
  map: "Map",
  funnel: "Funnel (steps)",
};
const GRANULARITY_LABELS: Record<ModuleGranularity, string> = {
  auto: "Fits the dates",
  day: "By day",
  week: "By week",
  month: "By month",
};
export const COMPARE_WORDS: Record<Compare, string> = {
  previous_period: "The period before",
  previous_year: "The same dates a year before",
  none: "No comparison",
};

/** A module's settings as the panel holds them while they're edited: possibly not valid yet. */
export type Draft = Record<string, unknown> & { id: string; type: ModuleType };
export type SetDraft = (patch: Record<string, unknown>) => void;

/** Drops settings left blank, so the module stores only what was chosen. */
function tidy(draft: Draft): Draft {
  const out: Draft = { id: draft.id, type: draft.type };
  for (const [k, v] of Object.entries(draft)) {
    if (v === undefined || (typeof v === "string" && v.trim() === "")) continue;
    if (Array.isArray(v) && v.length === 0 && k !== "metrics") continue;
    out[k] = v;
  }
  return out;
}

/** What a type's own settings get: the draft, a way to change it, and what there is to pick. */
export interface TypeSettingsProps {
  draft: Draft;
  set: SetDraft;
  /** A prefix for the ids of its fields. */
  id: string;
  dimensions: readonly Choice[];
  engagements: readonly Choice[];
  /** Every metric the brand has, to name the picked ones. */
  metrics: readonly MetricOption[];
}

/**
 * Each module type's place in the settings panel. A new type adds its entry here, and the panel
 * shows its settings with the ones every module has.
 */
export interface TypeSettings {
  /** The most metrics it shows, given its other settings. Absent: it shows none. */
  maxMetrics?: (draft: Draft) => number;
  /** Settings above the metrics: what it shows, and how. */
  Before?: (props: TypeSettingsProps) => ReactNode;
  /** Settings below the metrics. */
  After?: (props: TypeSettingsProps) => ReactNode;
}

export const TYPE_SETTINGS: Record<ModuleType, TypeSettings> = {
  kpis: {
    maxMetrics: () => 8,
    After: (props) => <UnderTheNumbers {...props} />,
  },
  scorecard: {
    maxMetrics: () => 1,
    After: (props) => <UnderTheNumbers {...props} />,
  },
  chart: {
    // Bars by a breakdown take up to four metrics; a donut or pie of shares takes one.
    maxMetrics: (draft) => (draft.breakdown && draft.chart !== "bar" ? 1 : 4),
    Before: ({ draft, set, id, dimensions }) => (
      <ChartSettings draft={draft} set={set} id={id} dims={dimensions} />
    ),
    After: ({ draft, set, id, metrics }) =>
      draft.chart === "funnel" ? (
        <FunnelSources draft={draft} metrics={metrics} />
      ) : draft.chart === "combo" ? (
        <fieldset className="flex flex-col gap-1" aria-describedby={`${id}-lines-help`}>
          <legend className="mb-1.5 text-[13px] font-medium">Drawn as lines</legend>
          <p id={`${id}-lines-help`} className="text-[13px] text-text-2">
            The rest are bars. With none ticked, the last metric is the line.
          </p>
          {((draft.metrics as string[] | undefined) ?? []).map((key, _, picked) => {
            const lines = (draft.lines as string[] | undefined) ?? [];
            const label = metrics.find((m) => m.key === key)?.label ?? key;
            return (
              <Check
                key={key}
                id={`${id}-line-${key}`}
                label={label}
                checked={lines.includes(key)}
                // At least one metric stays as bars.
                disabled={!lines.includes(key) && lines.length + 1 >= picked.length}
                onChange={(v) => {
                  const next = v ? [...lines, key] : lines.filter((k) => k !== key);
                  set({ lines: next.length > 0 ? next : undefined });
                }}
              />
            );
          })}
        </fieldset>
      ) : null,
  },
  table: {
    maxMetrics: (draft) => (draft.columns ? 1 : 12),
    Before: ({ draft, set, id, dimensions }) => (
      <TableSettings draft={draft} set={set} id={id} dims={dimensions} />
    ),
    After: ({ draft, set, id, dimensions, metrics }) => {
      const rows = draft.rows as { breakdown?: string } | undefined;
      const firstLabel = rows?.breakdown
        ? (dimensions.find((d) => d.key === rows.breakdown)?.label ?? rows.breakdown)
        : "Period";
      return (
        <TableOptions draft={draft} set={set} id={id} metrics={metrics} firstLabel={firstLabel} />
      );
    },
  },
  targets: {
    After: ({ draft, set, id, engagements }) => (
      <Field id={`${id}-engagement`} label="Engagement">
        <Select
          id={`${id}-engagement`}
          value={(draft.engagement as string | undefined) ?? ""}
          onChange={(e) => set({ engagement: e.target.value || undefined })}
        >
          <option value="">Every engagement that ran</option>
          {engagements.map((e) => (
            <option key={e.key} value={e.key}>
              {e.label}
            </option>
          ))}
        </Select>
      </Field>
    ),
  },
  column: {
    After: ({ draft, set, id }) => (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-text-2">
          Modules stack inside a column&apos;s width, so what&apos;s beside it lays out on its own.
          Put a module in it from that module&apos;s settings, under <strong>In a column</strong>.
        </p>
        <Check
          id={`${id}-divider`}
          label="A rule along its left edge"
          checked={draft.divider === true}
          onChange={(v) => set({ divider: v || undefined })}
        />
      </div>
    ),
  },
  text: {
    After: ({ draft, set, id }) => (
      <Field id={`${id}-body`} label="Text" help="Plain text. A blank line starts a paragraph.">
        <textarea
          id={`${id}-body`}
          className="min-h-32 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none"
          value={(draft.body as string | undefined) ?? ""}
          maxLength={5000}
          onChange={(e) => set({ body: e.target.value })}
          aria-describedby={`${id}-body-help`}
        />
      </Field>
    ),
  },
};

/** Under each key number, or a scorecard's one number: its trend and its target. */
/**
 * A funnel's steps from different sources (ADR 0042): there's no share between them, since Backcast
 * never divides one source by another, and only a team's blend combines them.
 */
function FunnelSources({ draft, metrics }: Pick<TypeSettingsProps, "draft" | "metrics">) {
  const crossings = funnelCrossings((draft.metrics as string[] | undefined) ?? []);
  if (crossings.length === 0) return null;
  const label = (key: string) => metrics.find((m) => m.key === key)?.label ?? key;
  return (
    <Alert tone="info">
      <p>
        No share between{" "}
        {crossings.map((c, i) => (
          <span key={`${c.from} ${c.to}`}>
            {i > 0 ? (i === crossings.length - 1 ? " or " : ", ") : null}
            {label(c.from)} and {label(c.to)}
          </span>
        ))}
        : they&apos;re from different sources, and Backcast never divides one source by another.
        Both steps still show. For a rate across sources, build a ratio blend on the Fields page and
        add it as a metric of its own.
      </p>
    </Alert>
  );
}

function UnderTheNumbers({ draft, set, id }: TypeSettingsProps) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-medium">
        {draft.type === "scorecard" ? "Under the number" : "Under each number"}
      </legend>
      <Check
        id={`${id}-spark`}
        label="A trend line"
        checked={draft.spark === true}
        onChange={(v) => set({ spark: v || undefined })}
      />
      <Check
        id={`${id}-targets`}
        label="Its target, when the brand has one"
        checked={draft.targets === true}
        onChange={(v) => set({ targets: v || undefined })}
      />
    </fieldset>
  );
}

/** Why a draft isn't a module yet, each problem named by its setting. */
function problemsOf(
  draft: Draft,
  metrics: readonly MetricOption[],
): { module: Module } | { problems: string[] } {
  const units = new Set(
    ((draft.metrics as string[] | undefined) ?? []).map(
      (k) => metrics.find((m) => m.key === k)?.unit ?? "count",
    ),
  );
  if (draft.type === "chart" && draft.chart === "combo" && units.size > 2) {
    return {
      problems: [
        "Metrics: a combo chart has at most two units, one per axis. Pick metrics in one or two units.",
      ],
    };
  }
  if (
    draft.type === "chart" &&
    draft.chart === "bar" &&
    draft.breakdown !== undefined &&
    units.size > 1
  ) {
    return {
      problems: [
        "Metrics: bars by a breakdown share one axis, so their metrics are in one unit. Pick metrics in one unit, or make a chart for each.",
      ],
    };
  }
  const parsed = Module.safeParse(tidy(draft));
  if (parsed.success) return { module: parsed.data };
  return {
    problems: parsed.error.issues.map((i) => {
      const where = i.path.filter((p) => typeof p === "string")[0];
      return where ? `${FIELD_NAMES[where] ?? where}: ${i.message}` : i.message;
    }),
  };
}

/**
 * The settings of one module, in the builder's panel, applied as they change: each edit that
 * makes a valid module goes to the report at once, and the canvas redraws it. An edit that
 * doesn't (no metric picked yet, say) stays here, with what's missing, until it's fixed.
 * `module` is the report's; a width or height set on the canvas shows here too.
 */
export function ModuleEditor({
  module,
  controls,
  metrics,
  dimensions,
  engagements,
  columns = [],
  onChange,
}: {
  module: Module;
  controls: readonly Control[];
  metrics: readonly MetricOption[];
  dimensions: readonly Choice[];
  engagements: readonly Choice[];
  /** The columns on its tab, which a module other than a column can sit in. */
  columns?: readonly Choice[];
  onChange: (module: Module) => void;
}) {
  // Kept as typed, untrimmed and maybe incomplete; the report gets the checked module.
  const [draft, setDraft] = useState<Draft>(module as Draft);
  const [problems, setProblems] = useState<string[]>([]);
  // A size changed on the canvas, not here.
  // A size changed on the canvas, or a column a drag put it in or took it out of.
  const { width, height, column } = module;
  useEffect(() => {
    setDraft((d) =>
      d.width === width && d.height === height && d.column === column
        ? d
        : { ...d, width, height, column },
    );
  }, [width, height, column]);
  const set: SetDraft = (patch) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    const checked = problemsOf(next, metrics);
    if ("module" in checked) {
      setProblems([]);
      onChange(checked.module);
    } else setProblems(checked.problems);
  };
  const id = useId();
  const own = TYPE_SETTINGS[draft.type];
  // A column shows nothing of its own: no title, and as tall as what it holds.
  const isColumn = draft.type === "column";
  const props: TypeSettingsProps = { draft, set, id, dimensions, engagements, metrics };
  return (
    <form
      className="flex flex-col gap-4"
      aria-label={`${TYPE_LABELS[draft.type]} settings`}
      onSubmit={(e) => e.preventDefault()}
    >
      <div aria-live="polite">
        {problems.length > 0 ? (
          <Alert tone="warning">
            <p>Not on the report until it&apos;s fixed:</p>
            <ul className="mt-1 list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
      </div>
      {own.Before ? <own.Before {...props} /> : null}
      {own.maxMetrics ? (
        <MetricPicker
          id={`${id}-metrics`}
          metrics={metrics}
          picked={(draft.metrics as string[] | undefined) ?? []}
          max={own.maxMetrics(draft)}
          onChange={(picked) => set({ metrics: picked, ...forMetrics(draft, picked) })}
        />
      ) : null}
      {own.After ? <own.After {...props} /> : null}
      {isColumn ? null : (
        <>
          <Field
            id={`${id}-title`}
            label={draft.type === "text" ? "Heading" : "Title"}
            help={draft.type === "text" ? undefined : "Leave it empty to name it from its metrics."}
          >
            <Input
              id={`${id}-title`}
              value={typeof draft.title === "string" ? draft.title : ""}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => set({ title: e.target.value })}
              aria-describedby={draft.type === "text" ? undefined : `${id}-title-help`}
            />
          </Field>
          <Field
            id={`${id}-subtitle`}
            label="Subtitle"
            help="Optional: a line under the title, such as where its numbers come from."
          >
            <Input
              id={`${id}-subtitle`}
              value={typeof draft.subtitle === "string" ? draft.subtitle : ""}
              maxLength={MAX_SUBTITLE}
              autoComplete="off"
              onChange={(e) => set({ subtitle: e.target.value })}
              aria-describedby={`${id}-subtitle-help`}
            />
          </Field>
        </>
      )}
      {isColumn || columns.length === 0 ? null : (
        <Field
          id={`${id}-column`}
          label="In a column"
          help="A module in a column stacks inside its width, and its own width is of the column's."
        >
          <Select
            id={`${id}-column`}
            value={(draft.column as string | undefined) ?? ""}
            onChange={(e) => set({ column: e.target.value || undefined })}
            aria-describedby={`${id}-column-help`}
          >
            <option value="">Not in a column</option>
            {columns.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field
        id={`${id}-width`}
        label="Width on a wide screen"
        help={
          draft.column
            ? "Of its column's width. On a phone, it's full width."
            : "On a phone, it's full width; on a tablet, a quarter is half and a sixth a third."
        }
      >
        <Select
          id={`${id}-width`}
          value={(draft.width as Width | undefined) ?? "full"}
          onChange={(e) => set({ width: e.target.value === "full" ? undefined : e.target.value })}
          aria-describedby={`${id}-width-help`}
        >
          {Object.entries(WIDTH_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      {isColumn ? null : (
        <Field
          id={`${id}-height`}
          label="Height on a wide screen"
          help="Rows it spans, so shorter modules can sit beside it. On a phone, it's as tall as it needs."
        >
          <Select
            id={`${id}-height`}
            value={String((draft.height as Height | undefined) ?? 1)}
            onChange={(e) => {
              const height = Number(e.target.value);
              set({ height: height === 1 ? undefined : height });
            }}
            aria-describedby={`${id}-height-help`}
          >
            {HEIGHTS.map((h) => (
              <option key={h} value={String(h)}>
                {HEIGHT_LABELS[h]}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {own.maxMetrics ? (
        <ControlSettings draft={draft} set={set} id={id} controls={controls} dims={dimensions} />
      ) : null}
    </form>
  );
}

const FIELD_NAMES: Record<string, string> = {
  metrics: "Metrics",
  title: "Title",
  subtitle: "Subtitle",
  body: "Text",
  chart: "Chart",
  limit: "Show",
  range: "Dates",
  compare: "Compared with",
  rows: "Rows",
  sort: "Sort",
};

/** A module's own fixed days, as a select value; the builder doesn't edit them yet. */
const FIXED = "fixed";

/**
 * What goes with a new list of metrics: directions only for metrics still shown, and a sort
 * only by the label or a metric still shown.
 */
function forMetrics(draft: Draft, picked: readonly string[]): Record<string, unknown> {
  const directions = draft.directions as Record<string, string> | undefined;
  const kept = directions
    ? Object.fromEntries(Object.entries(directions).filter(([k]) => picked.includes(k)))
    : undefined;
  const sort = draft.sort as { by: string } | undefined;
  const lines = (draft.lines as string[] | undefined)?.filter((k) => picked.includes(k));
  return {
    // A combo keeps at least one metric as bars.
    lines: lines && lines.length > 0 && lines.length < picked.length ? lines : undefined,
    stacked: draft.stacked === true && picked.length > 1 ? true : undefined,
    directions: kept && Object.keys(kept).length > 0 ? kept : undefined,
    sort: sort && (sort.by === "label" || picked.includes(sort.by)) ? sort : undefined,
    // A table's column settings, for the metrics it still shows.
    ...(draft.type === "table"
      ? {
          labels: keep(draft.labels, (k) => k === "label" || picked.includes(k)),
          number_style: keep(draft.number_style, (k) => picked.includes(k)),
          decimals: keep(draft.decimals, (k) => picked.includes(k)),
        }
      : {}),
  };
}

/** The entries of a settings map whose key passes, or undefined when none do. */
function keep(map: unknown, ok: (key: string) => boolean): Record<string, unknown> | undefined {
  if (!map || typeof map !== "object") return undefined;
  const kept = Object.entries(map).filter(([k]) => ok(k));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

function ChartSettings({
  draft,
  set,
  id,
  dims,
}: {
  draft: Draft;
  set: SetDraft;
  id: string;
  dims: readonly Choice[];
}) {
  const breakdown = draft.breakdown as string | undefined;
  const shares = draft.chart === "donut" || draft.chart === "pie";
  const map = draft.chart === "map";
  // One metric: a donut, pie or map. Keeps the kind, or bars where a map can't be drawn.
  const single = shares || map;
  return (
    <>
      <Field id={`${id}-by`} label="Shows">
        <Select
          id={`${id}-by`}
          value={breakdown ?? ""}
          onChange={(e) => {
            const by = e.target.value || undefined;
            const metrics = (draft.metrics as string[] | undefined) ?? [];
            // A map stays a map only by a place.
            const keep = shares || (map && isMapBreakdown(by));
            set(
              by
                ? {
                    breakdown: by,
                    chart: keep ? draft.chart : "bar",
                    granularity: undefined,
                    // Bars keep up to four metrics; a donut, pie or map keeps one.
                    ...(keep
                      ? { metrics: metrics.slice(0, 1), ...forMetrics(draft, metrics.slice(0, 1)) }
                      : forMetrics(draft, metrics)),
                    lines: undefined,
                  }
                : {
                    breakdown: undefined,
                    limit: undefined,
                    stacked: undefined,
                    vertical: undefined,
                    ...(single ? { chart: "line" } : {}),
                  },
            );
          }}
        >
          <option value="">Over time</option>
          {dims.map((d) => (
            <option key={d.key} value={d.key}>
              By {inSentence(d.label)}
            </option>
          ))}
        </Select>
      </Field>
      {breakdown ? (
        <Field
          id={`${id}-draw`}
          label="Draw as"
          help={
            isMapBreakdown(breakdown)
              ? "A donut shows each value's share of the whole. A map shades each country, or each US state. A rate, or a measure that can't be added up, shows as bars or a map."
              : "A donut shows each value's share of the whole. A rate, or a measure that can't be added up, shows as bars."
          }
        >
          <Select
            id={`${id}-draw`}
            value={single ? (draft.chart as string) : "bar"}
            onChange={(e) => {
              const donut = e.target.value === "donut" || e.target.value === "pie";
              const one = donut || e.target.value === "map";
              const metrics = (draft.metrics as string[] | undefined) ?? [];
              // A bars limit outside a donut's 2 to 6 slices would block saving: drop it to the
              // default.
              const limit = typeof draft.limit === "number" ? draft.limit : undefined;
              const outside = limit !== undefined && (limit < 2 || limit > MAX_DONUT_SLICES);
              set({
                chart: e.target.value,
                ...(donut && outside ? { limit: undefined } : {}),
                // A map shows every place.
                ...(e.target.value === "map" ? { limit: undefined } : {}),
                // A donut, pie or map shows one metric, never stacked or upright.
                ...(one
                  ? {
                      metrics: metrics.slice(0, 1),
                      ...forMetrics(draft, metrics.slice(0, 1)),
                      stacked: undefined,
                      vertical: undefined,
                    }
                  : {}),
              });
            }}
            aria-describedby={`${id}-draw-help`}
          >
            <option value="bar">Bars</option>
            <option value="donut">Donut (shares)</option>
            <option value="pie">Pie (shares)</option>
            {isMapBreakdown(breakdown) ? <option value="map">Map</option> : null}
          </Select>
        </Field>
      ) : null}
      {breakdown && !map ? (
        <Field
          id={`${id}-limit`}
          label={shares ? "Slices" : "Show"}
          help={
            shares
              ? "2 to 6, the default; past that the smallest are one Other slice."
              : "The largest values, up to 50."
          }
        >
          <Input
            id={`${id}-limit`}
            type="number"
            min={shares ? 2 : 1}
            max={shares ? MAX_DONUT_SLICES : 50}
            inputMode="numeric"
            value={typeof draft.limit === "number" ? draft.limit : ""}
            placeholder={shares ? "6" : "All"}
            onChange={(e) =>
              set({ limit: e.target.value === "" ? undefined : Number(e.target.value) })
            }
            aria-describedby={`${id}-limit-help`}
          />
        </Field>
      ) : null}
      {breakdown && !single ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1.5 text-[13px] font-medium">Bars</legend>
          <Check
            id={`${id}-vertical`}
            label="Upright columns"
            checked={draft.vertical === true}
            onChange={(v) => set({ vertical: v || undefined })}
          />
          <Check
            id={`${id}-stacked`}
            label="Stacked, one bar per value (two metrics or more that add up)"
            checked={draft.stacked === true}
            disabled={((draft.metrics as string[] | undefined) ?? []).length < 2}
            onChange={(v) => set({ stacked: v || undefined })}
          />
        </fieldset>
      ) : null}
      {breakdown ? null : (
        <>
          <Field
            id={`${id}-kind`}
            label="Chart"
            help={
              draft.chart === "funnel"
                ? "Each metric is a step, in the order added, with the share of the step before when both are from the same source. Put the widest first, like Impressions, then Clicks, then Orders."
                : draft.chart === "combo"
                  ? "Two to four metrics, as bars and lines on one chart. Metrics in one unit share an axis; a second unit gets the right axis, and a chart has two at most."
                  : undefined
            }
          >
            <Select
              id={`${id}-kind`}
              value={draft.chart as ChartKind}
              onChange={(e) =>
                set({
                  chart: e.target.value,
                  ...(e.target.value === "funnel" ? { granularity: undefined } : {}),
                  ...(e.target.value === "combo" ? {} : { lines: undefined }),
                })
              }
              aria-describedby={
                draft.chart === "funnel" || draft.chart === "combo" ? `${id}-kind-help` : undefined
              }
            >
              {[...OVER_TIME_KINDS, "combo" as const, "funnel" as const].map((k) => (
                <option key={k} value={k}>
                  {CHART_LABELS[k]}
                </option>
              ))}
            </Select>
          </Field>
          {draft.chart === "funnel" ? null : (
            <Field id={`${id}-granularity`} label="Points">
              <Select
                id={`${id}-granularity`}
                value={(draft.granularity as ModuleGranularity | undefined) ?? "auto"}
                onChange={(e) =>
                  set({ granularity: e.target.value === "auto" ? undefined : e.target.value })
                }
              >
                {GRANULARITIES.map((g) => (
                  <option key={g} value={g}>
                    {GRANULARITY_LABELS[g]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      )}
    </>
  );
}

function TableSettings({
  draft,
  set,
  id,
  dims,
}: {
  draft: Draft;
  set: SetDraft;
  id: string;
  dims: readonly Choice[];
}) {
  const rows = draft.rows as { breakdown: string } | { period: string };
  const value = "breakdown" in rows ? `by:${rows.breakdown}` : `period:${rows.period}`;
  return (
    <>
      <Field id={`${id}-rows`} label="A row for each">
        <Select
          id={`${id}-rows`}
          value={value}
          onChange={(e) => {
            const [kind, key] = e.target.value.split(":") as [string, string];
            const labels = draft.labels as Record<string, string> | undefined;
            const { label: _renamed, ...kept } = labels ?? {};
            set({
              rows: kind === "by" ? { breakdown: key } : { period: key },
              sort: undefined,
              // The first column's name was for the rows it had.
              labels: Object.keys(kept).length > 0 ? kept : undefined,
              // Columns by period need rows by a breakdown.
              ...(kind === "by" ? {} : { columns: undefined }),
            });
          }}
        >
          {dims.map((d) => (
            <option key={d.key} value={`by:${d.key}`}>
              {d.label}
            </option>
          ))}
          {PERIODS.map((p) => (
            <option key={p} value={`period:${p}`}>
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </option>
          ))}
        </Select>
      </Field>
      {"breakdown" in rows ? (
        <Field
          id={`${id}-columns`}
          label="Columns"
          help="A column per period turns it into a pivot: one metric, a column for each period and the row's total. By day, up to 92 days; pick weeks or months for longer."
        >
          <Select
            id={`${id}-columns`}
            value={(draft.columns as { period: string } | undefined)?.period ?? ""}
            onChange={(e) => {
              const period = e.target.value;
              const metrics = (draft.metrics as string[] | undefined) ?? [];
              const sort = draft.sort as { by: string } | undefined;
              set(
                period
                  ? {
                      columns: { period },
                      // A pivot isn't compared, so it has no change columns.
                      change_columns: undefined,
                      change_as: undefined,
                      metrics: metrics.slice(0, 1),
                      ...forMetrics(draft, metrics.slice(0, 1)),
                      ...(sort && sort.by !== "label" && sort.by !== metrics[0]
                        ? { sort: undefined }
                        : {}),
                    }
                  : { columns: undefined },
              );
            }}
            aria-describedby={`${id}-columns-help`}
          >
            <option value="">A column per metric</option>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                A column per {p}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field id={`${id}-limit`} label="Rows shown" help="Leave it empty for every row, up to 500.">
        <Input
          id={`${id}-limit`}
          type="number"
          min={1}
          max={500}
          inputMode="numeric"
          value={typeof draft.limit === "number" ? draft.limit : ""}
          onChange={(e) =>
            set({ limit: e.target.value === "" ? undefined : Number(e.target.value) })
          }
          aria-describedby={`${id}-limit-help`}
        />
      </Field>
      <Check
        id={`${id}-totals`}
        label="A totals row"
        checked={draft.totals === true}
        onChange={(v) => set({ totals: v || undefined })}
      />
    </>
  );
}

/**
 * Which of the report's controls the module follows. Ignoring the dates or the comparison means
 * fixing the module's own; ignoring a filter means the module reads every value.
 */
function ControlSettings({
  draft,
  set,
  id,
  controls,
  dims,
}: {
  draft: Draft;
  set: SetDraft;
  id: string;
  controls: readonly Control[];
  dims: readonly Choice[];
}) {
  const ignored = new Set((draft.ignore_controls as string[] | undefined) ?? []);
  const toggle = (controlId: string, ignore: boolean, patch: Record<string, unknown> = {}) => {
    const next = new Set(ignored);
    if (ignore) next.add(controlId);
    else next.delete(controlId);
    set({ ignore_controls: next.size > 0 ? [...next] : undefined, ...patch });
  };
  const range = controls.find((c) => c.type === "date_range");
  const compare = controls.find((c) => c.type === "compare");
  const filters = controls.filter((c) => c.type === "filter");
  return (
    <details className="rounded-md border border-sunken px-3 py-2">
      <summary className="cursor-pointer py-1 text-sm font-medium">
        The report&apos;s controls
      </summary>
      <div className="flex flex-col gap-4 pt-3">
        {range ? (
          <Field id={`${id}-range`} label="Dates">
            <Select
              id={`${id}-range`}
              value={
                ignored.has(range.id) && draft.range !== undefined
                  ? typeof draft.range === "string"
                    ? draft.range
                    : FIXED
                  : ""
              }
              onChange={(e) => {
                const own = e.target.value as RangePreset | typeof FIXED | "";
                if (own === FIXED) return;
                toggle(range.id, own !== "", { range: own || undefined });
              }}
            >
              <option value="">The report&apos;s dates</option>
              {ignored.has(range.id) && typeof draft.range === "object" ? (
                <option value={FIXED}>Fixed dates</option>
              ) : null}
              {RANGE_PRESETS.map((p) => (
                <option key={p} value={p}>
                  Always {RANGE_LABELS[p].toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {compare && draft.type === "table" && draft.columns ? (
          <p className="text-xs text-text-2">
            A table with a column per period isn&apos;t compared with another period.
          </p>
        ) : compare ? (
          <Field id={`${id}-compare`} label="Compared with">
            <Select
              id={`${id}-compare`}
              value={ignored.has(compare.id) ? ((draft.compare as Compare | undefined) ?? "") : ""}
              onChange={(e) => {
                const own = e.target.value as Compare | "";
                toggle(compare.id, own !== "", { compare: own || undefined });
              }}
            >
              <option value="">The report&apos;s comparison</option>
              {COMPARES.map((c) => (
                <option key={c} value={c}>
                  Always {COMPARE_WORDS[c].toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {filters.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-[13px] font-medium">Follows the filters</legend>
            {filters.map((f) => (
              <Check
                key={f.id}
                id={`${id}-follow-${f.id}`}
                label={f.label ?? dims.find((d) => d.key === f.dimension)?.label ?? f.dimension}
                checked={!ignored.has(f.id)}
                onChange={(follow) => toggle(f.id, !follow)}
              />
            ))}
          </fieldset>
        ) : null}
      </div>
    </details>
  );
}

/**
 * The module's metrics, in order: each picked one with buttons to move or remove it, and a list
 * of the rest (the catalog's, then the brand's custom ones) to add from.
 */
export function MetricPicker({
  id,
  metrics,
  picked,
  max,
  onChange,
}: {
  id: string;
  metrics: readonly MetricOption[];
  picked: readonly string[];
  max: number;
  onChange: (picked: string[]) => void;
}) {
  const [adding, setAdding] = useState("");
  const label = (key: string) => metrics.find((m) => m.key === key)?.label ?? key;
  const rest = metrics.filter((m) => !picked.includes(m.key));
  const full = picked.length >= max;
  const swap = (i: number, j: number) => {
    const next = [...picked];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    onChange(next);
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-medium">
        Metrics{" "}
        <span className="font-normal text-muted">
          ({picked.length} of up to {max})
        </span>
      </legend>
      {picked.length > 0 ? (
        <ol
          className="flex flex-col divide-y divide-sunken rounded-md border border-sunken"
          aria-label="Metrics picked"
        >
          {picked.map((key, i) => (
            <li key={key} className="flex min-h-11 items-center gap-1 pl-3 text-sm">
              <span className="mr-auto">{label(key)}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move ${label(key)} up`}
                disabled={i === 0}
                onClick={() => swap(i, i - 1)}
              >
                ↑
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move ${label(key)} down`}
                disabled={i === picked.length - 1}
                onClick={() => swap(i, i + 1)}
              >
                ↓
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${label(key)}`}
                onClick={() => onChange(picked.filter((k) => k !== key))}
              >
                ✕
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {picked.length > max ? (
        <p className="text-xs text-danger">
          Keep {max === 1 ? "one metric" : `up to ${max} metrics`}.
        </p>
      ) : null}
      <div className="flex gap-2">
        <label htmlFor={`${id}-add`} className="sr-only">
          Metric to add
        </label>
        <Select
          id={`${id}-add`}
          className="flex-1"
          value={adding}
          disabled={full}
          onChange={(e) => setAdding(e.target.value)}
        >
          <option value="">{full ? "No more metrics fit" : "Pick a metric"}</option>
          {rest.some((m) => m.group !== undefined) ? (
            [...new Set(rest.map((m) => m.group ?? ""))].map((group) => (
              <optgroup key={group} label={group}>
                {rest
                  .filter((m) => (m.group ?? "") === group)
                  .map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.blend ? `${m.label} (blend)` : m.label}
                    </option>
                  ))}
              </optgroup>
            ))
          ) : (
            <>
              <optgroup label="Catalog">
                {rest
                  .filter((m) => !m.custom)
                  .map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
              </optgroup>
              {rest.some((m) => m.custom) ? (
                <optgroup label="Custom, from sheets and files">
                  {rest
                    .filter((m) => m.custom)
                    .map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                </optgroup>
              ) : null}
            </>
          )}
        </Select>
        <Button
          variant="secondary"
          disabled={full || adding === ""}
          onClick={() => {
            onChange([...picked, adding]);
            setAdding("");
          }}
        >
          Add
        </Button>
      </div>
    </fieldset>
  );
}
