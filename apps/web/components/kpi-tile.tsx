import {
  Badge,
  cn,
  formatChange,
  formatValue,
  Icon,
  relativeChange,
  type ValueUnit,
} from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import type { MetricDirection } from "@backcast/semantic";
import { changeTone, type ChangeTone } from "../lib/overview.ts";

export interface KpiTileProps {
  label: string;
  /** A team's blend of sources (ADR 0042): its label carries the blend mark. */
  blend?: boolean | undefined;
  unit: ValueUnit;
  direction: MetricDirection;
  value: string | null;
  /** The compared period's value; undefined when there's no comparison. */
  previous?: string | null | undefined;
  /** True when the metric has no source in the warehouse yet. */
  unavailable: boolean;
  /** Said instead of "No data" when data retention removed the whole period (ADR 0025). */
  removed?: string | undefined;
  /** Said instead of "Nothing to compare" when it removed the whole compared period. */
  previousRemoved?: string | undefined;
  /** Said instead of the change when either period is partly removed by data retention. */
  noChange?: string | undefined;
  currency: string;
  locale?: string | undefined;
  /** Opens this metric in the chart. */
  href?: string | undefined;
  selected: boolean;
  /**
   * Size the number to the tile rather than the screen, for tiles in a card that can be narrow
   * (a report module a sixth of the row). Default: by the screen, as on the Overview.
   */
  fitToTile?: boolean | undefined;
  /** The value is approximate: shown with "≈", and this says why. */
  approximateNote?: string | undefined;
  /** More under the change, inside the tile: a report scorecard's trend line and target. */
  children?: ReactNode;
  className?: string | undefined;
}

const TONE_CLASS = {
  better: "text-success",
  worse: "text-danger",
  same: "text-muted",
  neutral: "text-text-2",
} as const;
// Neutral metrics say which way they moved, in words as well as the arrow.
const toneWord = (tone: ChangeTone, change: number) =>
  tone === "neutral"
    ? change > 0
      ? "up"
      : "down"
    : { better: "better", worse: "worse", same: "no change" }[tone];

/** A KPI tile (kit: Dashboard): name, value in mono, and the change with an icon and a word. */
export function KpiTile(props: KpiTileProps) {
  const opts = {
    unit: props.unit,
    currency: props.currency,
    locale: props.locale,
    approximate: props.approximateNote !== undefined,
  };
  const value = formatValue(props.value, opts);
  const change = props.previous === undefined ? null : relativeChange(props.value, props.previous);
  const tone = change === null ? null : changeTone(change, props.direction);
  const body = (
    <>
      <span className="text-[13px] leading-snug text-text-2">
        {props.label}
        {props.blend ? (
          <>
            {" "}
            <Badge className="ml-1 px-1.5 py-0 align-[1px] text-[11px]">Blend</Badge>
          </>
        ) : null}
      </span>
      <span
        className={cn(
          "tabular font-mono leading-tight font-medium",
          props.fitToTile
            ? "text-lg @[8.5rem]:text-[22px] @[11rem]:text-[28px]"
            : "text-[22px] sm:text-[28px]",
        )}
      >
        {value === null ? (
          <span className="text-muted">–</span>
        ) : props.approximateNote ? (
          <span title={props.approximateNote}>
            {value}
            <span className="sr-only"> ({props.approximateNote})</span>
          </span>
        ) : (
          value
        )}
      </span>
      <span className="flex items-center gap-1 text-xs">
        {props.unavailable ? (
          <span className="text-muted">No source yet</span>
        ) : value === null ? (
          <span className="text-muted">{props.removed ?? "No data"}</span>
        ) : props.noChange !== undefined && props.previous !== undefined ? (
          <span className="text-muted">{props.noChange}</span>
        ) : change !== null && tone !== null ? (
          <>
            <span className={cn("flex items-center gap-1 font-medium", TONE_CLASS[tone])}>
              {tone === "same" ? null : (
                <Icon name={change > 0 ? "up" : "down"} className="size-3.5" />
              )}
              <span className="tabular font-mono">
                {/* A neutral tile's visible word already says up or down. */}
                {tone === "same" || tone === "neutral" ? null : (
                  <span className="sr-only">{change > 0 ? "Up " : "Down "}</span>
                )}
                {formatChange(change, props.locale)}
              </span>
              <span>{toneWord(tone, change)}</span>
            </span>
          </>
        ) : props.previous !== undefined ? (
          <span className="text-muted">{props.previousRemoved ?? "Nothing to compare"}</span>
        ) : null}
      </span>
      {props.children}
    </>
  );
  const className = cn(
    "flex min-h-[116px] min-w-0 flex-col gap-1.5 rounded-lg border bg-surface p-3.5 sm:p-4",
    props.fitToTile && "@container",
    props.selected ? "border-action ring-1 ring-action" : "border-border",
    props.className,
  );
  return props.href ? (
    <Link
      href={props.href}
      scroll={false}
      aria-current={props.selected ? "true" : undefined}
      className={cn(className, "hover:border-border-strong")}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
