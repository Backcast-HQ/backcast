"use client";

import { useCallback } from "react";
import {
  EChart,
  tooltipLines,
  tooltipStyle,
  type CategoryLayout,
  type ChartColors,
} from "./echart.tsx";
import { formatValue, type ValueUnit } from "./format.ts";

export interface ComboSeries {
  name: string;
  /** Bars sit behind; lines are drawn over them. */
  draw: "bar" | "line";
  unit: ValueUnit;
  /** The values are approximate: the tooltip shows each with "≈". */
  approximate?: boolean | undefined;
  /** Exact decimal strings, null where there's no data (a gap, never 0). */
  values: readonly (string | null)[];
  /** The compared period, point for point: a dashed `--muted` line, for lines only. */
  compare?: readonly (string | null)[] | undefined;
}

export interface ComboChartProps {
  /** Labels along the x axis, one per point, already formatted. */
  labels: readonly string[];
  /** The compared period's own labels, so the tooltip names its days. */
  compareLabels?: readonly string[] | undefined;
  /**
   * In order; series `i` is `--viz-(i+1)`. At most two units: the first unit's series share the
   * left axis, the second's the right. A series in a third unit isn't drawn.
   */
  series: readonly ComboSeries[];
  currency: string;
  locale?: string | undefined;
  /** Says what the chart shows, for screen readers. */
  label: string;
  className?: string | undefined;
  /** Told where each label sits along the x axis whenever the chart draws or resizes. */
  onLayout?: CategoryLayout | undefined;
}

/** The value axes a combo draws: one per unit, in order of first use, at most two. */
function comboAxes(series: readonly Pick<ComboSeries, "unit">[]): ValueUnit[] {
  const units: ValueUnit[] = [];
  for (const s of series) if (!units.includes(s.unit)) units.push(s.unit);
  return units.slice(0, 2);
}

/**
 * Bars and lines over time on one chart (ADR 0019): two value axes only when the series are in
 * two units, each axis named by its series and its ticks in its unit, so two units never share an
 * axis. The compared period is a dashed `--muted` line for each line series, as `LineChart`'s; bars
 * aren't compared.
 */
export function ComboChart(props: ComboChartProps) {
  const { labels, compareLabels, series, currency, locale } = props;
  const option = useCallback(
    (c: ChartColors) => {
      const axes = comboAxes(series);
      const drawn = series
        .map((s, i) => ({ ...s, color: c.series[i % c.series.length] ?? c.line }))
        .filter((s) => axes.includes(s.unit));
      const num = (vs: readonly (string | null)[]) =>
        vs.map((v) => (v === null ? null : Number(v)));
      const fmt = (v: unknown, unit: ValueUnit, approximate?: boolean) =>
        formatValue(typeof v === "number" || typeof v === "string" ? v : null, {
          unit,
          currency,
          locale,
          approximate,
        }) ?? "No data";
      const out: Record<string, unknown>[] = [];
      for (const s of drawn) {
        const yAxisIndex = axes.indexOf(s.unit);
        if (s.draw === "bar") {
          out.push({
            name: s.name,
            type: "bar",
            yAxisIndex,
            data: num(s.values),
            itemStyle: { color: s.color, borderRadius: [3, 3, 0, 0] },
            barMaxWidth: 24,
            z: 1,
          });
          continue;
        }
        out.push({
          name: s.name,
          type: "line",
          yAxisIndex,
          data: num(s.values),
          showSymbol: false,
          connectNulls: false,
          lineStyle: { color: s.color, width: 2.5 },
          itemStyle: { color: s.color },
          z: 3,
        });
        if (s.compare) {
          out.push({
            name: `${s.name}, compared`,
            type: "line",
            yAxisIndex,
            data: num(s.compare),
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: c.muted, width: 1.5, type: "dashed" },
            itemStyle: { color: c.muted },
            z: 2,
          });
        }
      }
      const tooltip = (params: unknown) => {
        const i = (Array.isArray(params) ? params[0] : params)?.dataIndex ?? 0;
        const lines: { text: string; faded?: boolean }[] = [{ text: labels[i] ?? "" }];
        for (const s of drawn)
          lines.push({ text: `${s.name}: ${fmt(s.values[i], s.unit, s.approximate)}` });
        for (const s of drawn) {
          if (s.draw !== "line" || !s.compare) continue;
          const day = compareLabels?.[i];
          lines.push({
            text: `${s.name}${day ? `, ${day}` : ""}: ${fmt(s.compare[i], s.unit, s.approximate)}`,
            faded: true,
          });
        }
        return tooltipLines(lines);
      };
      return {
        grid: { left: 8, right: 8, top: 28, bottom: 4, containLabel: true },
        xAxis: {
          type: "category",
          data: [...labels],
          axisLine: { lineStyle: { color: c.border } },
          axisTick: { show: false },
          axisLabel: { color: c.muted, hideOverlap: true, fontSize: 11 },
        },
        yAxis: axes.map((unit, a) => ({
          type: "value",
          position: a === 0 ? "left" : "right",
          // Named by what it measures, so each axis says its unit.
          name: drawn
            .filter((s) => s.unit === unit)
            .map((s) => s.name)
            .join(", "),
          nameTextStyle: { color: c.muted, fontSize: 11, align: a === 0 ? "left" : "right" },
          splitNumber: 4,
          ...(unit === "count" ? { minInterval: 1 } : {}),
          splitLine: a === 0 ? { lineStyle: { color: c.grid } } : { show: false },
          axisLabel: {
            color: c.muted,
            fontSize: 11,
            fontFamily: c.mono,
            formatter: (v: number) =>
              formatValue(v, { unit, currency, locale, compact: true }) ?? "",
          },
        })),
        tooltip: { trigger: "axis", ...tooltipStyle(c), formatter: tooltip },
        series: out,
      };
    },
    [labels, compareLabels, series, currency, locale],
  );
  return (
    <EChart
      option={option}
      label={props.label}
      className={props.className}
      onLayout={props.onLayout}
    />
  );
}

/**
 * The key to a chart of several series: each series' swatch (a square for bars, a line for lines)
 * in its `--viz-N` color with its name, and the compared days as a dashed swatch. The swatches are
 * hidden from screen readers; the chart's label says what it shows.
 */
export function SeriesLegend({
  items,
  compared,
  className,
}: {
  items: readonly { name: string; draw: "bar" | "line"; note?: string | undefined }[];
  compared?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <ul
      className={["flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-2", className]
        .filter(Boolean)
        .join(" ")}
      aria-label="Legend"
    >
      {items.map((item, i) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={
              item.draw === "bar"
                ? "size-2.5 rounded-sm [print-color-adjust:exact]"
                : "h-0.5 w-4 rounded [print-color-adjust:exact]"
            }
            style={{ background: `var(--viz-${(i % 6) + 1})` }}
          />
          {item.name}
          {/* A space, so the note reads as its own word aloud and when copied. */}
          {item.note ? (
            <>
              {" "}
              <span className="text-muted">{item.note}</span>
            </>
          ) : null}
        </li>
      ))}
      {compared ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" />
          {compared}
        </li>
      ) : null}
    </ul>
  );
}
