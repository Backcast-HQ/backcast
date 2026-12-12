"use client";

import { useCallback, type CSSProperties } from "react";
import { EChart, tooltipLines, tooltipStyle, type ChartColors } from "./echart.tsx";
import { formatValue, type ValueUnit } from "./format.ts";

export interface BarSeries {
  name: string;
  /** One per category, in the categories' order: exact decimal strings, null for no data. */
  values: readonly (string | null)[];
  /** One per category: the change against the compared days, in words, for the tooltip. */
  changes?: readonly (string | null)[] | undefined;
}

export interface BreakdownBarChartProps {
  /** A breakdown's values, largest first. */
  categories: readonly string[];
  /** In order; series `i` is `--viz-(i+1)`. All in `unit`, so they share one value axis. */
  series: readonly BarSeries[];
  unit: ValueUnit;
  /** One bar per category with the series stacked in it; otherwise side by side. */
  stacked?: boolean | undefined;
  /** Upright columns; otherwise bars across, the largest at the top. */
  vertical?: boolean | undefined;
  currency: string;
  locale?: string | undefined;
  /** Says what the chart shows, for screen readers. */
  label: string;
  className?: string | undefined;
  style?: CSSProperties | undefined;
}

/**
 * Bars by a breakdown for one or more metrics in one unit (so one value axis), side by side or
 * stacked, across or upright, each metric in its `--viz-N` color.
 */
export function BreakdownBarChart(props: BreakdownBarChartProps) {
  const { categories, series, unit, stacked, vertical, currency, locale } = props;
  const option = useCallback(
    (c: ChartColors) => {
      // A category axis across is drawn bottom up: reverse it, so the largest is at the top.
      const order = vertical ? categories.map((_, i) => i) : categories.map((_, i) => i).reverse();
      const fmt = (v: unknown, compact = false) =>
        formatValue(typeof v === "number" || typeof v === "string" ? v : null, {
          unit,
          currency,
          locale,
          compact,
        });
      const valueAxis = {
        type: "value",
        splitNumber: 4,
        ...(unit === "count" ? { minInterval: 1 } : {}),
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: {
          color: c.muted,
          fontSize: 11,
          fontFamily: c.mono,
          formatter: (v: number) => fmt(v, true) ?? "",
        },
      };
      const categoryAxis = {
        type: "category",
        data: order.map((i) => categories[i] ?? ""),
        axisLine: { lineStyle: { color: c.border } },
        axisTick: { show: false },
        axisLabel: vertical
          ? { color: c.text, fontSize: 11, hideOverlap: true, width: 96, overflow: "truncate" }
          : { color: c.text, fontSize: 12, width: 140, overflow: "truncate" },
      };
      const last = series.length - 1;
      const tooltip = (params: unknown) => {
        const points = (Array.isArray(params) ? params : [params]) as { dataIndex: number }[];
        const at = order[points[0]?.dataIndex ?? 0] ?? 0;
        return tooltipLines([
          { text: categories[at] ?? "" },
          ...series.map((s) => {
            const change = s.changes?.[at];
            const value = fmt(s.values[at]) ?? "No data";
            return { text: `${s.name}: ${value}${change ? `, ${change}` : ""}` };
          }),
        ]);
      };
      return {
        grid: { left: 8, right: 16, top: 8, bottom: 4, containLabel: true },
        xAxis: vertical ? categoryAxis : valueAxis,
        yAxis: vertical ? valueAxis : categoryAxis,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          ...tooltipStyle(c),
          formatter: tooltip,
        },
        series: series.map((s, i) => ({
          name: s.name,
          type: "bar",
          ...(stacked ? { stack: "all" } : {}),
          data: order.map((at) => {
            const v = s.values[at];
            return v === null || v === undefined ? null : Number(v);
          }),
          itemStyle: {
            color: c.series[i % c.series.length] ?? c.line,
            // Only a bar's end is rounded; in a stack, only the last series'.
            borderRadius: stacked && i !== last ? 0 : vertical ? [3, 3, 0, 0] : [0, 3, 3, 0],
          },
          barMaxWidth: vertical ? 28 : 16,
        })),
      };
    },
    [categories, series, unit, stacked, vertical, currency, locale],
  );
  return (
    <EChart option={option} label={props.label} className={props.className} style={props.style} />
  );
}

export interface PieSlice {
  label: string;
  amount: string;
  /** Of the whole, 0 to 1. */
  share: number;
  other?: boolean | undefined;
}

/**
 * A full pie of shares, each slice in its `--viz-N` color ("Other" muted), with its share written
 * on it when it's 5% or more. The legend beside it, drawn by the caller, names every slice.
 */
export function PieChart({
  slices,
  unit,
  currency,
  locale,
  label,
  className,
}: {
  slices: readonly PieSlice[];
  unit: ValueUnit;
  currency: string;
  locale?: string | undefined;
  label: string;
  className?: string | undefined;
}) {
  const option = useCallback(
    (c: ChartColors) => {
      const percent = (share: number) =>
        new Intl.NumberFormat(locale, {
          style: "percent",
          maximumFractionDigits: share < 0.1 ? 1 : 0,
        }).format(share);
      return {
        tooltip: {
          trigger: "item",
          ...tooltipStyle(c),
          formatter: (p: { dataIndex: number }) => {
            const s = slices[p.dataIndex];
            if (!s) return tooltipLines([]);
            const value = formatValue(s.amount, { unit, currency, locale }) ?? "";
            return tooltipLines([{ text: `${s.label}: ${value}, ${percent(s.share)}` }]);
          },
        },
        series: [
          {
            type: "pie",
            radius: [0, "92%"],
            startAngle: 90,
            label: {
              show: true,
              position: "inside",
              // The theme's text on a halo of the surface reads on any slice color.
              color: c.text,
              textBorderColor: c.surface,
              textBorderWidth: 3,
              fontSize: 11,
              fontWeight: 600,
              formatter: (p: { dataIndex: number }) => {
                const s = slices[p.dataIndex];
                return s && s.share >= 0.05 ? percent(s.share) : "";
              },
            },
            labelLine: { show: false },
            itemStyle: { borderColor: c.surface, borderWidth: 1 },
            data: slices.map((s, i) => ({
              name: s.label,
              value: Number(s.amount),
              itemStyle: { color: s.other ? c.muted : (c.series[i % c.series.length] ?? c.line) },
            })),
          },
        ],
      };
    },
    [slices, unit, currency, locale],
  );
  return <EChart option={option} label={label} className={className} />;
}
