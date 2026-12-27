"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { CHART_TIMEOUT_MS, chartDrawn, chartLoading, loadChart } from "./chart-state.ts";

/**
 * The theme's colors as a chart takes them, read from CSS variables on the chart's own element, so
 * dark mode and a brand's theme (ADR 0029) on any element around it apply.
 */
export interface ChartColors {
  /** `--viz-1` to `--viz-6`: categorical, in order. */
  series: string[];
  line: string;
  area: string;
  grid: string;
  muted: string;
  text: string;
  surface: string;
  /** `--sunken`: a place a map has no data for. */
  sunken: string;
  border: string;
  font: string;
  mono: string;
}

export function readChartColors(el: Element): ChartColors {
  const style = getComputedStyle(el);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    series: [1, 2, 3, 4, 5, 6].map((i) => v(`--viz-${i}`)),
    line: v("--chart-line"),
    area: v("--chart-area"),
    grid: v("--chart-grid"),
    muted: v("--muted"),
    text: v("--text"),
    surface: v("--surface"),
    sunken: v("--sunken"),
    border: v("--border"),
    font: style.fontFamily,
    mono: v("--font-mono"),
  };
}

/** The ECharts option a chart draws, built from the theme's colors. */
export type ChartOption = (colors: ChartColors) => Record<string, unknown>;

/** Tooltip box settings every chart shares. */
export function tooltipStyle(c: ChartColors) {
  return {
    confine: true,
    backgroundColor: c.surface,
    borderColor: c.border,
    textStyle: { color: c.text, fontFamily: c.font, fontSize: 12 },
  };
}

/**
 * A tooltip of lines of text, built from text nodes, never HTML strings, so a campaign name or
 * any other value from the data can't inject markup.
 */
export function tooltipLines(lines: readonly { text: string; faded?: boolean }[]): HTMLElement {
  const box = document.createElement("div");
  for (const line of lines) {
    const row = document.createElement("div");
    row.textContent = line.text;
    if (line.faded) row.style.opacity = "0.75";
    box.append(row);
  }
  return box;
}

/**
 * Where each category of a chart's x axis sits, in pixels from the chart's left edge: what a
 * row of markers under the chart (ADR 0053's flags) lines up with. Empty for a chart with no
 * category axis.
 */
export type CategoryLayout = (xs: readonly number[]) => void;

interface PixelChart {
  convertToPixel: (finder: { xAxisIndex: number }, value: number) => unknown;
  getOption: () => unknown;
}

/** Each category's x, read off a drawn chart. */
export function categoryPositions(chart: PixelChart): number[] {
  const option = chart.getOption() as { xAxis?: { type?: string; data?: unknown[] }[] };
  const axis = option.xAxis?.[0];
  if (!axis || axis.type !== "category" || !Array.isArray(axis.data)) return [];
  const xs: number[] = [];
  for (let i = 0; i < axis.data.length; i++) {
    const x = chart.convertToPixel({ xAxisIndex: 0 }, i);
    xs.push(typeof x === "number" ? x : Array.isArray(x) ? Number(x[0]) : Number.NaN);
  }
  return xs.every(Number.isFinite) ? xs : [];
}

/** A map outline a chart draws on: its name, and where the app serves its GeoJSON. */
export interface MapOutline {
  name: string;
  url: string;
}

/** Outlines, fetched once per page and only by a chart that draws one. A failed fetch retries. */
const outlines = new Map<string, Promise<unknown>>();
export function loadOutline(map: MapOutline): Promise<unknown> {
  let loading = outlines.get(map.url);
  if (!loading) {
    loading = fetch(map.url, { signal: AbortSignal.timeout(CHART_TIMEOUT_MS) }).then((r) => {
      if (!r.ok) throw new Error(`The map outline ${map.name} couldn't be loaded (${r.status}).`);
      return r.json() as Promise<unknown>;
    });
    loading.catch(() => outlines.delete(map.url));
    outlines.set(map.url, loading);
  }
  return loading;
}

/**
 * One ECharts chart, loaded on first render (only the parts reports use, SVG renderer). `option`
 * should keep its identity between renders (`useCallback`): the chart redraws when it changes,
 * when the theme class on <html> changes, and resizes with its box. `label` says what it shows,
 * for screen readers; a table of the same numbers sits beside every chart. A map chart names its
 * `map`, whose outline is fetched and registered before it draws.
 */
export function EChart({
  option,
  label,
  className,
  style,
  map,
  onPointClick,
  onLayout,
}: {
  option: ChartOption;
  label: string;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  map?: MapOutline | undefined;
  /**
   * Told the series and point a click or tap lands on. A pointer's shortcut only: whatever it
   * opens must also be reachable from a control beside the chart, for keyboards.
   */
  onPointClick?: ((point: { seriesName: string; dataIndex: number }) => void) | undefined;
  /** Told where each category of the x axis sits whenever the chart draws or resizes. */
  onLayout?: CategoryLayout | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const clicked = useRef(onPointClick);
  const laidOut = useRef(onLayout);
  useEffect(() => {
    clicked.current = onPointClick;
  }, [onPointClick]);
  useEffect(() => {
    laidOut.current = onLayout;
  }, [onLayout]);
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
          // A map that can't load its outline says so; its table still has the numbers.
          map ? loadOutline(map) : null,
        ]),
      );
      if (disposed || !loaded) return;
      const [core, charts, components, renderers, geo] = loaded;
      core.use([
        charts.LineChart,
        charts.BarChart,
        charts.PieChart,
        charts.MapChart,
        components.GridComponent,
        components.TooltipComponent,
        components.AriaComponent,
        components.VisualMapComponent,
        renderers.SVGRenderer,
      ]);
      if (map && geo) core.registerMap(map.name, geo as Parameters<typeof core.registerMap>[1]);
      const chart = core.init(el, undefined, { renderer: "svg" });
      chart.on("click", (p: { seriesName?: string; dataIndex?: number }) => {
        if (p.seriesName !== undefined && p.dataIndex !== undefined) {
          clicked.current?.({ seriesName: p.seriesName, dataIndex: p.dataIndex });
        }
      });
      const draw = () => {
        const c = readChartColors(el);
        chart.setOption(
          {
            animation: false,
            aria: { enabled: true, label: { description: label } },
            textStyle: { fontFamily: c.font, color: c.muted },
            ...option(c),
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
  }, [option, label, map]);
  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      data-chart="loading"
      className={className}
      style={style}
    />
  );
}
