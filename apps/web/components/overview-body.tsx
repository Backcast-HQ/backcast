import { getMetric, type MetricDefinition } from "@backcast/semantic";
import { Alert, Card, CardTitle, formatValue, LineChart } from "@backcast/ui";
import { warningNotices } from "../lib/notices.ts";
import {
  changeCaveat,
  comparedRemovedFor,
  removedByRetention,
  removedFor,
} from "../lib/retention.ts";
import { EmptyValue } from "./empty-value.tsx";
import type { OverviewData } from "../lib/overview-data.ts";
import {
  COMPARES,
  formatDay,
  formatDays,
  type OverviewMetric,
  type OverviewView,
} from "../lib/overview.ts";
import { KpiTile } from "./kpi-tile.tsx";

function metric(key: string): MetricDefinition {
  const m = getMetric(key);
  if (!m) throw new Error(`${key} is not in the catalog`);
  return m;
}

/**
 * The Overview under its header and controls: the dates shown, a tile per headline metric against
 * the comparison, and one metric by day with its table. The team's Overview and a shared link (ADR
 * 0020) both show it. `tileHref` makes each tile a link that charts its metric; without it, as on
 * a shared page, where the metric is locked, the tiles are plain.
 */
export function OverviewBody({
  data,
  view,
  locale,
  tileHref,
}: {
  data: OverviewData;
  view: OverviewView;
  locale: string | undefined;
  tileHref?: (metric: OverviewMetric) => string;
}) {
  const { tiles, totals, unbound, charted, series, granularity } = data;
  const { meta } = totals;
  const total = totals.rows[0]?.values ?? {};
  const previous = totals.compare_rows?.[0]?.values;
  const notices = warningNotices(
    [...meta.warnings, ...(meta.compare_warnings ?? [])],
    (key) => getMetric(key)?.label ?? key,
    meta.time_zone,
    locale,
  );
  // Days the install's data retention setting removed say so, not "No data" (ADR 0025).
  const removed = removedByRetention([...meta.warnings, ...(meta.compare_warnings ?? [])]);
  const complete = meta.complete_through >= data.days.from;
  const shown = complete ? formatDays(data.days.from, meta.complete_through, locale) : null;
  const chartMetric = charted ? metric(charted) : null;
  const fmtOpts = chartMetric ? { unit: chartMetric.unit, currency: meta.currency, locale } : null;
  return (
    <>
      <p className="text-sm text-text-2">
        {shown ? (
          <>
            <span className="font-medium text-text">{shown}</span>
            {meta.compare_range
              ? `, compared with ${formatDays(meta.compare_range.from, meta.compare_range.to, locale)}`
              : null}
          </>
        ) : (
          "None of these days has finished yet."
        )}
        <span className="text-muted">
          {" "}
          · {meta.currency} · {meta.time_zone.replaceAll("_", " ")}
        </span>
      </p>
      {notices.length > 0 ? (
        <Alert tone="warning">
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <section aria-label="Totals" className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {tiles.map((key) => {
          const m = metric(key);
          const unavailable = unbound.has(key);
          return (
            <KpiTile
              key={key}
              label={m.label}
              unit={m.unit}
              direction={m.direction}
              value={total[key] ?? null}
              previous={previous ? (previous[key] ?? null) : undefined}
              unavailable={unavailable}
              removed={removedFor(removed, data.days.to)}
              previousRemoved={
                meta.compare_range ? comparedRemovedFor(removed, meta.compare_range.to) : undefined
              }
              noChange={changeCaveat(removed, data.days, meta.compare_range)}
              currency={meta.currency}
              locale={locale}
              href={unavailable || !tileHref ? undefined : tileHref(key)}
              selected={key === charted}
            />
          );
        })}
      </section>
      {chartMetric && series && fmtOpts ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle>
              {chartMetric.label} by {granularity}
            </CardTitle>
            <ul className="flex flex-wrap gap-3 text-xs text-text-2" aria-label="Legend">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-0.5 w-4 rounded bg-(--chart-line)" />
                {shown ?? "This period"}
              </li>
              {series.compare_rows ? (
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-0.5 w-4 rounded bg-muted" />
                  {COMPARES[view.compare]}
                </li>
              ) : null}
            </ul>
          </div>
          <LineChart
            className="h-56 w-full sm:h-72"
            label={`${chartMetric.label} by ${granularity}, ${shown ?? ""}. The same numbers are in the table below.`}
            name={chartMetric.label}
            compareName={series.compare_rows ? COMPARES[view.compare] : undefined}
            labels={series.rows.map((r) => formatDay(r.from, locale))}
            compareLabels={series.compare_rows?.map((r) => formatDay(r.from, locale))}
            values={series.rows.map((r) => r.values[chartMetric.key] ?? null)}
            emptyLabels={series.rows.map((r) => removedFor(removed, r.to))}
            compareEmptyLabels={series.compare_rows?.map((r) => removedFor(removed, r.to))}
            compare={series.compare_rows?.map((r) => r.values[chartMetric.key] ?? null)}
            unit={chartMetric.unit}
            currency={meta.currency}
            locale={locale}
          />
          <details className="text-sm">
            <summary className="cursor-pointer text-text-2">Show as a table</summary>
            <div className="mt-2 max-h-80 overflow-auto">
              <table className="w-full text-left">
                <thead className="text-xs text-muted">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">
                      {granularity === "day" ? "Day" : "Week"}
                    </th>
                    <th scope="col" className="py-1.5 text-right font-medium">
                      {chartMetric.label}
                    </th>
                    {series.compare_rows ? (
                      <th scope="col" className="py-1.5 text-right font-medium">
                        {COMPARES[view.compare]}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="tabular font-mono">
                  {series.rows.map((r, i) => {
                    const prev = series.compare_rows?.[i];
                    return (
                      <tr key={r.from} className="border-t border-sunken">
                        <th scope="row" className="py-1.5 font-sans font-normal">
                          {formatDays(r.from, r.to, locale)}
                        </th>
                        <td className="py-1.5 text-right">
                          {formatValue(r.values[chartMetric.key] ?? null, fmtOpts) ?? (
                            <EmptyValue removed={removed} to={r.to} />
                          )}
                        </td>
                        {prev ? (
                          <td className="py-1.5 text-right">
                            {formatValue(prev.values[chartMetric.key] ?? null, fmtOpts) ?? (
                              <EmptyValue removed={removed} to={prev.to} />
                            )}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </Card>
      ) : null}
      <p className="text-xs text-muted">
        Complete through {formatDays(meta.complete_through, meta.complete_through, locale)}. Days
        with no rows show no value rather than zero.
      </p>
    </>
  );
}
