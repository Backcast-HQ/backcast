"use client";

// The Posts tab's activity timeline (ADR 0052): the account metric by day, a dot on each day a post
// went out, and a site or store series on its own axis from its own source, never added to the
// social one. Tapping a dot, or a day's button under the chart, lists that day's posts with their
// numbers at the age chosen. Captions are data, shown as text.
import {
  EChart,
  formatValue,
  tooltipLines,
  tooltipStyle,
  type ChartColors,
  type ValueUnit,
} from "@backcast/ui";
import type { QueryFlag } from "@backcast/core";
import { useCallback, useState } from "react";
import type { PostView } from "../../lib/social-posts.ts";
import { ChartTable, inTable } from "../chart-table.tsx";
import { FlagRow, type ChartNotes } from "../flags/flag-row.tsx";
import { PostNumbers } from "./post-numbers.tsx";

export interface TimelineProps {
  days: readonly string[];
  /** Labels along the x axis, already formatted, one per day. */
  labels: readonly string[];
  account: { label: string; unit: ValueUnit; values: readonly (string | null)[] } | null;
  site: { label: string; values: readonly (string | null)[] } | null;
  posts: readonly number[];
  byDay: Readonly<Record<string, PostView[]>>;
  age: number;
  hasReach: boolean;
  currency: string;
  locale?: string | undefined;
  /** The account's flags (ADR 0053), with each source's name, and where a note is saved. */
  flags: readonly QueryFlag[];
  sourceNames: Readonly<Record<string, string>>;
  notes?: ChartNotes | undefined;
}

export function PostsTimeline(props: TimelineProps) {
  const { days, labels, account, site, posts, byDay, currency, locale } = props;
  const postDays = days.filter((_, i) => (posts[i] ?? 0) > 0);
  const [picked, setPicked] = useState<string | null>(postDays.at(-1) ?? null);
  const [xs, setXs] = useState<readonly number[]>([]);
  const onLayout = useCallback(
    (next: readonly number[]) =>
      setXs((prev) =>
        prev.length === next.length &&
        prev.every((x, i) => Math.round(x) === Math.round(next[i] ?? 0))
          ? prev
          : next,
      ),
    [],
  );
  const option = useCallback(
    (c: ChartColors) => {
      const num = (vs: readonly (string | null)[]) =>
        vs.map((v) => (v === null ? null : Number(v)));
      const fmt = (v: unknown, unit: ValueUnit) =>
        formatValue(typeof v === "number" ? v : null, { unit, currency, locale }) ?? "No data";
      const accountValues = account ? num(account.values) : days.map(() => 0);
      const series: Record<string, unknown>[] = [];
      if (account) {
        series.push({
          name: account.label,
          type: "line",
          yAxisIndex: 0,
          data: accountValues,
          showSymbol: false,
          lineStyle: { color: c.series[0], width: 2 },
          itemStyle: { color: c.series[0] },
        });
      }
      series.push({
        name: "Posts",
        type: "line",
        yAxisIndex: 0,
        data: days.map((_, i) => ((posts[i] ?? 0) > 0 ? (accountValues[i] ?? 0) : null)),
        lineStyle: { width: 0, opacity: 0 },
        symbol: "circle",
        showAllSymbol: true,
        symbolSize: 11,
        itemStyle: { color: c.surface, borderColor: c.series[1], borderWidth: 3 },
        z: 5,
        cursor: "pointer",
      });
      if (site) {
        series.push({
          name: site.label,
          type: "line",
          yAxisIndex: 1,
          data: num(site.values),
          showSymbol: false,
          lineStyle: { color: c.series[2], width: 2, type: "dashed" },
          itemStyle: { color: c.series[2] },
        });
      }
      const axis = (name: string, unit: ValueUnit) => ({
        type: "value",
        name,
        nameTextStyle: { color: c.muted, fontSize: 11, align: "left" },
        axisLabel: {
          color: c.muted,
          fontSize: 11,
          formatter: (v: number) => formatValue(v, { unit, currency, locale, compact: true }) ?? "",
        },
        splitLine: { lineStyle: { color: c.grid } },
      });
      return {
        grid: { left: 8, right: 8, top: 36, bottom: 8, containLabel: true },
        tooltip: {
          ...tooltipStyle(c),
          trigger: "axis",
          formatter: (items: { dataIndex: number }[]) => {
            const i = items[0]?.dataIndex ?? 0;
            const lines: { text: string; faded?: boolean }[] = [{ text: labels[i] ?? "" }];
            if (account)
              lines.push({ text: `${account.label}: ${fmt(accountValues[i], account.unit)}` });
            if (site) {
              const v = site.values[i];
              lines.push({
                text: `${site.label}: ${fmt(v === null || v === undefined ? null : Number(v), "count")}`,
              });
            }
            const n = posts[i] ?? 0;
            if (n > 0) lines.push({ text: n === 1 ? "1 post" : `${n} posts`, faded: true });
            return tooltipLines(lines);
          },
        },
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: { color: c.muted, fontSize: 11, hideOverlap: true },
          axisLine: { lineStyle: { color: c.grid } },
        },
        yAxis: [
          axis(account?.label ?? "", account?.unit ?? "count"),
          ...(site ? [{ ...axis(site.label, "count"), splitLine: { show: false } }] : []),
        ],
        series,
      };
    },
    [account, site, days, labels, posts, currency, locale],
  );
  const onPointClick = useCallback(
    (point: { seriesName: string; dataIndex: number }) => {
      const day = days[point.dataIndex];
      if (day && (posts[point.dataIndex] ?? 0) > 0) setPicked(day);
    },
    [days, posts],
  );
  const name = `${account?.label ?? "Posts"} by day`;
  const value = (v: string | null | undefined, unit: ValueUnit) =>
    formatValue(v ?? null, { unit, currency, locale }) ?? "No data";
  const labelOf = (day: string) => labels[days.indexOf(day)] ?? day;
  const listed = picked ? (byDay[picked] ?? []) : [];
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-2" aria-label="Chart key">
        {account ? (
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded bg-[var(--viz-1)]" />
            {account.label}
          </li>
        ) : null}
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-2.5 w-2.5 rounded-full border-[3px] border-[var(--viz-2)]"
          />
          A day posts went out
        </li>
        {site ? (
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-0 w-4 border-t-2 border-dashed border-[var(--viz-3)]" />
            {site.label} (right axis, its own source)
          </li>
        ) : null}
      </ul>
      <EChart
        option={option}
        label={`${name}, with the days posts went out, ${labels[0] ?? ""} to ${labels.at(-1) ?? ""}.${inTable()}`}
        className="h-56 w-full sm:h-72"
        onPointClick={onPointClick}
        onLayout={onLayout}
      />
      <FlagRow
        periods={days.map((d) => ({ from: d, to: d }))}
        labels={labels}
        flags={props.flags}
        xs={xs}
        place="posts"
        sourceNames={props.sourceNames}
        notes={props.notes}
        chart={name}
      />
      <ChartTable
        caption={`${name}, as a table`}
        head={["Day", ...(account ? [account.label] : []), "Posts", ...(site ? [site.label] : [])]}
        rows={days.map((_, i) => [
          labels[i] ?? "",
          ...(account ? [value(account.values[i], account.unit)] : []),
          String(posts[i] ?? 0),
          ...(site ? [value(site.values[i], "count")] : []),
        ])}
      />
      {postDays.length === 0 ? (
        <p className="text-sm text-text-2">No posts went out in this period.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold" id="post-days">
            Days posts went out
          </h3>
          <div
            className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
            role="group"
            aria-labelledby="post-days"
          >
            {postDays.map((day) => {
              const n = byDay[day]?.length ?? posts[days.indexOf(day)] ?? 0;
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={picked === day}
                  onClick={() => setPicked(day)}
                  className="shrink-0 rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm text-text aria-pressed:border-focus aria-pressed:bg-sunken"
                >
                  {labelOf(day)} · {n === 1 ? "1 post" : `${n} posts`}
                </button>
              );
            })}
          </div>
          {picked ? (
            <section aria-live="polite" aria-label={`Posts on ${labelOf(picked)}`}>
              <ul className="flex flex-col divide-y divide-border">
                {listed.map((p) => (
                  <li key={p.id} className="flex flex-col gap-1.5 py-2.5">
                    <p className="line-clamp-2 text-sm text-text">{p.caption ?? "(no caption)"}</p>
                    <p className="text-xs text-text-2">
                      {p.time} · {p.formatLabel}
                      {p.category ? ` · ${p.category}` : ""}
                    </p>
                    <PostNumbers
                      post={p}
                      age={props.age}
                      hasReach={props.hasReach}
                      currency={currency}
                      locale={locale}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
