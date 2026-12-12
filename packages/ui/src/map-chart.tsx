"use client";

import { useCallback } from "react";
import {
  EChart,
  tooltipLines,
  tooltipStyle,
  type ChartColors,
  type MapOutline,
} from "./echart.tsx";
import { formatValue, type ValueUnit } from "./format.ts";

/**
 * The outlines a map draws on, served from the app's own origin (apps/web/public/geo, built by
 * `pnpm --filter @backcast/ui build:maps`). US states are named as geo.region names them, and
 * countries by the alpha-2 code geo.country holds.
 */
export const US_STATES: MapOutline = { name: "us-states", url: "/geo/us-states.json" };
export const WORLD: MapOutline = { name: "world-countries", url: "/geo/world-countries.json" };

export interface MapArea {
  /** The outline's name for it: a state's name, or a country's alpha-2 code. */
  key: string;
  /** For people: "California", "United States". */
  label: string;
  /** An exact decimal string. */
  amount: string;
  /** The change against the compared days, in words, for the tooltip. */
  change?: string | undefined;
}

/** A hex color `share` of the way from `from` to `to`, for the palest step of the scale. */
function mix(from: string, to: string, share: number): string {
  const rgb = (hex: string) => {
    const h = hex.replace("#", "");
    const full = h.length === 3 ? [...h].map((x) => x + x).join("") : h;
    return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  };
  const a = rgb(from);
  const b = rgb(to);
  if ([...a, ...b].some((n) => Number.isNaN(n))) return to;
  return `#${a
    .map((x, i) => Math.round(x + ((b[i] ?? x) - x) * share))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * Places shaded by one metric, from a pale tint of `--viz-1` at the least to `--viz-1` at the
 * most, as Signal's and Looker's filled maps are. A place with no data is `--sunken`, never 0.
 * The US map is already projected (Albers, Alaska and Hawaii inset); the world is longitude and
 * latitude.
 */
export function MapChart({
  map,
  areas,
  unit,
  currency,
  locale,
  label,
  className,
}: {
  map: MapOutline;
  areas: readonly MapArea[];
  unit: ValueUnit;
  currency: string;
  locale?: string | undefined;
  label: string;
  className?: string | undefined;
}) {
  const option = useCallback(
    (c: ChartColors) => {
      const byKey = new Map(areas.map((a) => [a.key, a]));
      const values = areas.map((a) => Number(a.amount)).filter((n) => Number.isFinite(n));
      const min = Math.min(0, ...values);
      const max = Math.max(1, ...values);
      const fmt = (v: number | string) =>
        formatValue(v, { unit, currency, locale, compact: true }) ?? "";
      const high = c.series[0] ?? c.line;
      const projected = map.name === US_STATES.name;
      return {
        tooltip: {
          trigger: "item",
          ...tooltipStyle(c),
          formatter: (p: { name: string }) => {
            const a = byKey.get(p.name);
            if (!a) return tooltipLines([{ text: p.name }, { text: "No data", faded: true }]);
            const value = formatValue(a.amount, { unit, currency, locale }) ?? "";
            return tooltipLines([
              { text: a.label },
              { text: `${value}${a.change ? `, ${a.change}` : ""}` },
            ]);
          },
        },
        visualMap: {
          type: "continuous",
          min,
          max,
          orient: "horizontal",
          left: 0,
          bottom: 0,
          itemWidth: 10,
          itemHeight: 96,
          calculable: false,
          text: [fmt(max), fmt(min)],
          textGap: 6,
          textStyle: { color: c.muted, fontSize: 11, fontFamily: c.mono },
          inRange: { color: [mix(c.surface, high, 0.15), high] },
          seriesIndex: 0,
        },
        series: [
          {
            type: "map",
            map: map.name,
            // Projected outlines draw as they are; ECharts' 0.75 squeezes them as if they were
            // latitude and longitude.
            aspectScale: projected ? 1 : 0.75,
            // Fit inside the box without stretching to its shape.
            preserveAspect: "contain",
            roam: false,
            top: 4,
            bottom: 32,
            left: 4,
            right: 4,
            itemStyle: { areaColor: c.sunken, borderColor: c.surface, borderWidth: 0.6 },
            emphasis: {
              label: { show: false },
              itemStyle: { areaColor: c.series[1] ?? high, borderColor: c.text, borderWidth: 1 },
            },
            select: { disabled: true },
            data: areas.map((a) => ({ name: a.key, value: Number(a.amount) })),
          },
        ],
      };
    },
    [map, areas, unit, currency, locale],
  );
  return <EChart option={option} label={label} className={className} map={map} />;
}
