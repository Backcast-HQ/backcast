"use client";

// A date-axis chart with its flags under it (ADR 0053): the chart says where each period sits, and
// the marker row lines its markers up with them.
import type { QueryFlag } from "@backcast/core";
import { ComboChart, LineChart, type ComboChartProps, type LineChartProps } from "@backcast/ui";
import { useState } from "react";
import type { FlagPlace } from "../../lib/flags.ts";
import { FlagRow } from "./flag-row.tsx";

export interface ChartFlags {
  periods: readonly { from: string; to: string }[];
  flags: readonly QueryFlag[];
  place: FlagPlace;
  sourceNames: Readonly<Record<string, string>>;
  notes?: { slug: string; brandId: string } | undefined;
}

/** Same as two arrays of positions, to the pixel: a resize to the same layout redraws nothing. */
const samePositions = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => Math.round(x) === Math.round(b[i] ?? Number.NaN));

function useLayout() {
  const [xs, setXs] = useState<readonly number[]>([]);
  return [
    xs,
    (next: readonly number[]) => setXs((prev) => (samePositions(prev, next) ? prev : next)),
  ] as const;
}

/** A chart that grows to fill a tall module makes its wrapper grow with it. */
const grows = (className: string | undefined) =>
  className?.includes("sm:flex-1") ? " sm:flex-1" : "";

export function FlaggedLineChart({ flags, ...props }: LineChartProps & { flags: ChartFlags }) {
  const [xs, onLayout] = useLayout();
  return (
    <div className={`flex min-w-0 flex-col gap-1${grows(props.className)}`}>
      <LineChart {...props} onLayout={onLayout} />
      <FlagRow {...flags} labels={props.labels} xs={xs} chart={props.name} />
    </div>
  );
}

export function FlaggedComboChart({ flags, ...props }: ComboChartProps & { flags: ChartFlags }) {
  const [xs, onLayout] = useLayout();
  return (
    <div className={`flex min-w-0 flex-col gap-1${grows(props.className)}`}>
      <ComboChart {...props} onLayout={onLayout} />
      <FlagRow {...flags} labels={props.labels} xs={xs} chart={props.label} />
    </div>
  );
}
