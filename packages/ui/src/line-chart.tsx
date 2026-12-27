"use client";

import { useEffect, useRef } from "react";
import { chartDrawn, chartLoading, loadChart } from "./chart-state.ts";
import { categoryPositions, type CategoryLayout } from "./echart.tsx";
import { formatValue, type ValueUnit } from "./format.ts";

export interface LineChartProps {
  /** Labels along the x axis, one per point, already formatted. */
  labels: readonly string[];
  /** The plotted series: exact decimal strings, null where there's no data (a gap, never 0). */
  values: readonly (string | null)[];
  /** The compared period, point for point, drawn as a quieter dashed line (or paler bars). */
  compare?: readonly (string | null)[] | undefined;
  /** The compared period's own labels, point for point, so the tooltip names its days. */
  compareLabels?: readonly string[] | undefined;
  /**
   * What the tooltip says for a point with no value, point for point (default "No data"), such as
   * a month removed by data retention. The same for `compare` in `compareEmptyLabels`.
   */
  emptyLabels?: readonly (string | undefined)[] | undefined;
  compareEmptyLabels?: readonly (string | undefined)[] | undefined;
  /** Names for the tooltip. */
  name: string;
  compareName?: string | undefined;
  unit: ValueUnit;
  /** The values are approximate: the tooltip shows each with "≈". */
  approximate?: boolean | undefined;
  currency: string;
  locale?: string | undefined;
  /** Says what the chart shows, for screen readers; a table of the same numbers sits beside it. */
  label: string;
  /** A filled line (the default), a plain line, or bars, one per label. */
  kind?: "area" | "line" | "bar" | undefined;
  className?: string;
  /** Told where each label sits along the x axis whenever the chart draws or resizes. */
  onLayout?: CategoryLayout | undefined;
}

// The chart reads its colors from CSS variables on its own element, so dark mode and any scoped
// override follow; it redraws when the theme class on <html> changes.
const vars = (el: Element) => {
  const style = getComputedStyle(el);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    line: v("--chart-line"),
    area: v("--chart-area"),
    grid: v("--chart-grid"),
    compare: v("--muted"),
    muted: v("--muted"),
    text: v("--text"),
    surface: v("--surface"),
    border: v("--border"),
    font: style.fontFamily,
    mono: v("--font-mono"),
  };
};

/**
 * A line chart on ECharts, loaded on first render (only the parts used, SVG renderer). The compared
 * period is a dashed muted line; `ChartLegend` draws the key. Not for targets: those are a dashed
 * ink line, drawn by a chart that has one.
 */
export function LineChart(props: LineChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { labels, values, compare, compareLabels, name, compareName, unit, currency, locale } =
    props;
  const { emptyLabels, compareEmptyLabels } = props;
  const kind = props.kind ?? "area";
  const laidOut = useRef(props.onLayout);
  useEffect(() => {
    laidOut.current = props.onLayout;
  }, [props.onLayout]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      const loaded = await loadChart(
        el,
        Promise.all([
          import("echarts/core"),
          import("echarts/charts"),
          import("echarts/components"),
          import("echarts/renderers"),
        ]),
      );
      if (disposed || !loaded) return;
      const [core, charts, components, renderers] = loaded;
      core.use([
        charts.LineChart,
        charts.BarChart,
        components.GridComponent,
        components.TooltipComponent,
        components.AriaComponent,
        renderers.SVGRenderer,
      ]);
      const chart = core.init(el, undefined, { renderer: "svg" });
      const fmt = (v: unknown, empty: string | undefined) =>
        formatValue(typeof v === "number" || typeof v === "string" ? v : null, {
          unit,
          currency,
          locale,
          approximate: props.approximate,
        }) ??
        empty ??
        "No data";
      const axisLabel = (v: number) =>
        formatValue(v, { unit, currency, locale, compact: true }) ?? "";
      // Built from text nodes, never HTML strings, so no label can inject markup.
      const tooltip = (params: unknown) => {
        const box = document.createElement("div");
        const points = Array.isArray(params) ? params : [params];
        for (const p of points as { seriesIndex: number; dataIndex: number; value: unknown }[]) {
          const isCompare = compare !== undefined && p.seriesIndex === 0;
          const day = (isCompare ? compareLabels : labels)?.[p.dataIndex] ?? "";
          const row = document.createElement("div");
          const empty = (isCompare ? compareEmptyLabels : emptyLabels)?.[p.dataIndex];
          row.textContent = `${day}: ${fmt(p.value, empty)}`;
          if (isCompare) row.style.opacity = "0.75";
          box.append(row);
        }
        return box;
      };
      const draw = () => {
        const c = vars(el);
        const data = (vs: readonly (string | null)[]) =>
          vs.map((v) => (v === null ? null : Number(v)));
        const bar = kind === "bar";
        const main = bar
          ? { name, type: "bar" as const, data: data(values), itemStyle: { color: c.line }, z: 2 }
          : {
              name,
              type: "line" as const,
              data: data(values),
              showSymbol: false,
              connectNulls: false,
              lineStyle: { color: c.line, width: 2 },
              itemStyle: { color: c.line },
              areaStyle: { color: kind === "area" ? c.area : "transparent" },
              z: 2,
            };
        const series: Record<string, unknown>[] = [main];
        if (compare) {
          series.unshift(
            bar
              ? {
                  name: compareName ?? "",
                  type: "bar" as const,
                  data: data(compare),
                  itemStyle: { color: c.compare, opacity: 0.5 },
                  z: 1,
                }
              : {
                  name: compareName ?? "",
                  type: "line" as const,
                  data: data(compare),
                  showSymbol: false,
                  connectNulls: false,
                  lineStyle: { color: c.compare, width: 1.5, type: "dashed" },
                  itemStyle: { color: c.compare },
                  areaStyle: { color: "transparent" },
                  z: 1,
                },
          );
        }
        chart.setOption(
          {
            animation: false,
            aria: { enabled: true, label: { description: props.label } },
            textStyle: { fontFamily: c.font, color: c.muted },
            grid: { left: 8, right: 8, top: 12, bottom: 4, containLabel: true },
            xAxis: {
              type: "category",
              data: [...labels],
              boundaryGap: bar,
              axisLine: { lineStyle: { color: c.border } },
              axisTick: { show: false },
              axisLabel: { color: c.muted, hideOverlap: true, fontSize: 11 },
            },
            yAxis: {
              type: "value",
              splitNumber: 4,
              // A count's axis steps in whole numbers, never 0.5 of an order.
              ...(unit === "count" ? { minInterval: 1 } : {}),
              splitLine: { lineStyle: { color: c.grid } },
              axisLabel: {
                color: c.muted,
                fontSize: 11,
                fontFamily: c.mono,
                formatter: axisLabel,
              },
            },
            tooltip: {
              trigger: "axis",
              confine: true,
              backgroundColor: c.surface,
              borderColor: c.border,
              textStyle: { color: c.text, fontFamily: c.font, fontSize: 12 },
              formatter: tooltip,
            },
            series,
          },
          { notMerge: true },
        );
        laidOut.current?.(categoryPositions(chart));
        chartDrawn(el);
      };
      draw();
      const resize = new ResizeObserver(() => {
        chart.resize();
        laidOut.current?.(categoryPositions(chart));
      });
      resize.observe(el);
      const theme = new MutationObserver(draw);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      cleanup = () => {
        resize.disconnect();
        theme.disconnect();
        chart.dispose();
        chartLoading(el);
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [
    labels,
    values,
    compare,
    compareLabels,
    emptyLabels,
    compareEmptyLabels,
    name,
    compareName,
    unit,
    currency,
    locale,
    props.label,
    kind,
  ]);

  return (
    <div
      ref={ref}
      role="img"
      aria-label={props.label}
      data-chart="loading"
      className={props.className}
    />
  );
}

/**
 * The key to a `LineChart`: a solid swatch for the period shown and a dashed one for the compared
 * period (squares for bars), each with its label. The chart's own label already tells screen
 * readers what it shows, so the swatches are hidden from them and the labels are plain text.
 */
export function ChartLegend({
  shown,
  compared,
  kind = "area",
  className,
}: {
  shown: string;
  compared?: string | undefined;
  kind?: LineChartProps["kind"];
  className?: string | undefined;
}) {
  const bar = kind === "bar";
  return (
    <ul
      className={["flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-2", className]
        .filter(Boolean)
        .join(" ")}
      aria-label="Legend"
    >
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={
            bar
              ? "size-2.5 rounded-sm bg-(--chart-line) [print-color-adjust:exact]"
              : "h-0.5 w-4 rounded bg-(--chart-line) [print-color-adjust:exact]"
          }
        />
        {shown}
      </li>
      {compared ? (
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={
              bar
                ? "size-2.5 rounded-sm bg-muted opacity-50 [print-color-adjust:exact]"
                : "w-4 border-t-2 border-dashed border-muted"
            }
          />
          {compared}
        </li>
      ) : null}
    </ul>
  );
}
