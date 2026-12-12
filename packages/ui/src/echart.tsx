"use client";

import { useEffect, useRef, type CSSProperties } from "react";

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
 * One ECharts chart, loaded on first render (only the parts reports use, SVG renderer). `option`
 * should keep its identity between renders (`useCallback`): the chart redraws when it changes,
 * when the theme class on <html> changes, and resizes with its box. `label` says what it shows,
 * for screen readers; a table of the same numbers sits beside every chart.
 */
export function EChart({
  option,
  label,
  className,
  style,
}: {
  option: ChartOption;
  label: string;
  className?: string | undefined;
  style?: CSSProperties | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      const [core, charts, components, renderers] = await Promise.all([
        import("echarts/core"),
        import("echarts/charts"),
        import("echarts/components"),
        import("echarts/renderers"),
      ]);
      if (disposed) return;
      core.use([
        charts.LineChart,
        charts.BarChart,
        charts.PieChart,
        components.GridComponent,
        components.TooltipComponent,
        components.AriaComponent,
        renderers.SVGRenderer,
      ]);
      const chart = core.init(el, undefined, { renderer: "svg" });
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
      };
      draw();
      const resize = new ResizeObserver(() => chart.resize());
      resize.observe(el);
      const theme = new MutationObserver(draw);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      cleanup = () => {
        resize.disconnect();
        theme.disconnect();
        chart.dispose();
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [option, label]);
  return <div ref={ref} role="img" aria-label={label} className={className} style={style} />;
}
