"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EChart,
  loadOutline,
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

/** The palest step of the scale: this share of the way from `--surface` to `--viz-1`. */
const PALEST = 0.35;

/** A hex color `share` of the way from `from` to `to`; `to` if either isn't a hex color. */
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

/** The names an outline's features carry, once it has loaded; null while loading or on failure. */
function useOutlineNames(map: MapOutline): { names: Set<string> | null; failed: boolean } {
  const [state, setState] = useState<{ names: Set<string> | null; failed: boolean }>({
    names: null,
    failed: false,
  });
  useEffect(() => {
    let live = true;
    loadOutline(map).then(
      (geo) => {
        const features = (geo as { features?: { properties?: { name?: unknown } }[] }).features;
        const names = new Set(
          (features ?? []).flatMap((f) =>
            typeof f.properties?.name === "string" ? [f.properties.name] : [],
          ),
        );
        if (live) setState({ names, failed: false });
      },
      () => {
        if (live) setState({ names: null, failed: true });
      },
    );
    return () => {
      live = false;
    };
  }, [map]);
  return state;
}

/**
 * Places shaded by one metric on a scale from zero (a pale tint of `--viz-1`) to the most drawn
 * (`--viz-1`), as Signal's and Looker's filled maps are. A place with no data is `--sunken`, never
 * 0, and a hovered one keeps its color under a darker border. The key is HTML under the map. A
 * place the outline has no shape for (a small country at 1:110m) is named under the map and left
 * out of the scale. The US map is already projected (Albers, Alaska and Hawaii inset); the world
 * is longitude and latitude.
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
  const { names, failed } = useOutlineNames(map);
  const drawn = useMemo(
    // Nothing until the outline's names are known, so the scale is set once, by places drawn.
    () => (names ? areas.filter((a) => names.has(a.key)) : []),
    [areas, names],
  );
  const missing = names ? areas.filter((a) => !names.has(a.key)) : [];
  const values = drawn.map((a) => Number(a.amount)).filter((n) => Number.isFinite(n));
  // From zero, or from the least when a value is below it; the most drawn at the top.
  const low = Math.min(0, ...values);
  const most = Math.max(low, ...values);
  const high = most > low ? most : low + 1;
  const fmt = (v: number) => formatValue(v, { unit, currency, locale, compact: true }) ?? "";
  const option = useCallback(
    (c: ChartColors) => {
      // A missing variable reads as "", so `||`, not `??`.
      const top = c.series[0] || c.line;
      const bottom = mix(c.surface, top, PALEST);
      const shade = (v: number) =>
        mix(bottom, top, Math.min(1, Math.max(0, (v - low) / (high - low))));
      const byKey = new Map(drawn.map((a) => [a.key, a]));
      const countries =
        map.name === WORLD.name
          ? new Intl.DisplayNames([locale ?? "en-US"], { type: "region", fallback: "code" })
          : null;
      const placeName = (key: string) => {
        try {
          return countries?.of(key) ?? key;
        } catch {
          return key;
        }
      };
      return {
        tooltip: {
          trigger: "item",
          ...tooltipStyle(c),
          formatter: (p: { name: string }) => {
            const a = byKey.get(p.name);
            if (!a) {
              return tooltipLines([{ text: placeName(p.name) }, { text: "No data", faded: true }]);
            }
            const value = formatValue(a.amount, { unit, currency, locale }) ?? "";
            return tooltipLines([
              { text: a.label },
              { text: `${value}${a.change ? `, ${a.change}` : ""}` },
            ]);
          },
        },
        series: [
          {
            type: "map",
            map: map.name,
            // Projected outlines draw as they are; ECharts' 0.75 squeezes them as if they were
            // latitude and longitude.
            aspectScale: map.name === US_STATES.name ? 1 : 0.75,
            // Fit inside the box without stretching to its shape.
            preserveAspect: "contain",
            roam: false,
            top: 4,
            bottom: 4,
            left: 4,
            right: 4,
            itemStyle: { areaColor: c.sunken, borderColor: c.surface, borderWidth: 0.6 },
            // A hovered place keeps its color, data or none, under a border in the text color.
            emphasis: {
              label: { show: false },
              itemStyle: { areaColor: c.sunken, borderColor: c.text, borderWidth: 1.2 },
            },
            select: { disabled: true },
            data: drawn.map((a) => {
              const color = shade(Number(a.amount));
              return {
                name: a.key,
                value: Number(a.amount),
                itemStyle: { areaColor: color },
                emphasis: { itemStyle: { areaColor: color } },
              };
            }),
          },
        ],
      };
    },
    [map, drawn, low, high, unit, currency, locale],
  );
  if (failed) {
    return (
      <p className="text-sm text-text-2">The map couldn&rsquo;t load. The table has every place.</p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {names ? (
        <EChart option={option} label={label} className={className} map={map} />
      ) : (
        <div role="img" aria-label={label} data-chart="loading" className={className} />
      )}
      <div className="flex items-center gap-2 font-mono text-[11px] text-muted" aria-hidden="true">
        <span className="tabular">{fmt(low)}</span>
        <span
          className="h-2 w-24 rounded-sm [print-color-adjust:exact]"
          style={{
            background: `linear-gradient(to right, color-mix(in srgb, var(--viz-1) ${PALEST * 100}%, var(--surface)), var(--viz-1))`,
          }}
        />
        {most > low ? <span className="tabular">{fmt(high)}</span> : null}
        <span
          className="ml-2 size-2 rounded-sm bg-sunken [print-color-adjust:exact]"
          aria-hidden="true"
        />
        <span className="font-sans">No data</span>
      </div>
      {missing.length > 0 ? (
        <p className="text-xs text-text-2">
          Not on this map, which has no outline for them at its scale:{" "}
          {missing.map((a) => a.label).join(", ")}. They&rsquo;re in the table, and left out of the
          shading.
        </p>
      ) : null}
    </div>
  );
}
