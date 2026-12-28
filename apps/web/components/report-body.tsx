import { Alert, Card, CardTitle, formatValue, LineChart } from "@backcast/ui";
import { warningNotices } from "../lib/notices.ts";
import { emptyLabel, removedByRetention, removedFor } from "../lib/retention.ts";
import { ChartTable, inTable } from "./chart-table.tsx";
import { EmptyValue } from "./empty-value.tsx";
import { formatDay, formatDays } from "../lib/overview.ts";
import {
  describeChange,
  monthLabel,
  monthLastYear,
  previousMonth,
  shortMonth,
  type ReportView,
} from "../lib/report.ts";
import type { ReportData } from "../lib/report-data.ts";
import { RunningTargetsList } from "./running-targets.tsx";
import { isApproximate, metricInfo, type MetricInfo } from "../lib/report-view.ts";

/** A tile's metric, with its source in its label ("Revenue · Shopify", ADR 0042). */
const metric = (key: string): MetricInfo => metricInfo(key);

/**
 * A month's report under its header and controls: the Results table against the month before and
 * the same month last year, how each target did, and one metric by day. The team's Report tab and
 * a shared link (ADR 0020) both show it; what's in `report` decides which targets appear.
 */
export function ReportBody({
  report,
  view,
  locale,
  paper = false,
}: {
  report: ReportData;
  view: ReportView;
  locale: string | undefined;
  /** Laid out for a renderer to print (ADR 0059). */
  paper?: boolean;
}) {
  const { month, previous, lastYear, tiles, unbound, charted, series } = report;
  const currency = month.meta.currency;
  const values = month.rows[0]?.values ?? {};
  const partial = month.meta.complete_through < report.span.to;
  // Only whole months are compared: a month that hasn't synced through its end, this one or the
  // one it's set against, would read as a fall that didn't happen.
  const before = report.previousComplete && !partial ? (previous.rows[0]?.values ?? {}) : {};
  const yearAgo = report.lastYearComplete && !partial ? (lastYear.rows[0]?.values ?? {}) : {};
  // A month, or the ones it's set against, removed by data retention says so (ADR 0025).
  const retention = [...month.meta.warnings, ...previous.meta.warnings, ...lastYear.meta.warnings];
  const removed = removedByRetention(retention);
  const notices = warningNotices(
    [...month.meta.warnings, ...retention.filter((w) => w.code === "data_retention")],
    (key) => metric(key).label,
    locale,
  );
  const chartMetric = charted ? metric(charted) : null;

  return (
    <>
      <p className="text-sm text-text-2">
        {formatDays(report.span.from, report.span.to, locale)}
        <span className="text-muted">
          {" "}
          · {currency} · {month.meta.time_zone.replaceAll("_", " ")}
          {view.internal ? " · Includes internal targets" : ""}
        </span>
      </p>
      {partial ? (
        <Alert tone="warning">
          Some sources have only synced through{" "}
          {formatDays(month.meta.complete_through, month.meta.complete_through, locale)}, so this
          month isn&apos;t complete yet, and it isn&apos;t compared with other months.
        </Alert>
      ) : null}
      {notices.length > 0 ? (
        <Alert tone="warning">
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Card className="flex flex-col gap-3 break-inside-avoid">
        <CardTitle>Results</CardTitle>
        {/* Focusable so it can scroll sideways from the keyboard on a phone. */}
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Results table">
          <table className="w-full text-left text-[13px] sm:text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th scope="col" className="py-2 font-medium">
                  Metric
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">
                  {shortMonth(view.month, locale)}
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">
                  vs {shortMonth(previousMonth(view.month), locale)}
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">
                  vs {shortMonth(monthLastYear(view.month), locale)}
                </th>
              </tr>
            </thead>
            <tbody>
              {tiles.map((key) => {
                const m = metric(key);
                const opts = { unit: m.unit, currency, locale, approximate: isApproximate(key) };
                return (
                  <tr key={key} className="border-t border-sunken">
                    <th scope="row" className="py-2 font-normal">
                      {m.label}
                    </th>
                    <td className="tabular py-2 pl-2 text-right font-mono whitespace-nowrap">
                      {unbound.has(key)
                        ? "No source yet"
                        : (formatValue(values[key] ?? null, opts) ?? (
                            <EmptyValue removed={removed} to={report.span.to} />
                          ))}
                    </td>
                    <td className="tabular py-2 pl-2 text-right font-mono whitespace-nowrap text-text-2">
                      {unbound.has(key) ? "–" : describeChange(values[key], before[key], locale)}
                    </td>
                    <td className="tabular py-2 pl-2 text-right font-mono whitespace-nowrap text-text-2">
                      {unbound.has(key) ? "–" : describeChange(values[key], yearAgo[key], locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="flex flex-col gap-3 break-inside-avoid">
        <CardTitle>Targets</CardTitle>
        <RunningTargetsList
          running={report}
          currency={currency}
          locale={locale}
          empty={
            view.internal
              ? "No engagement that ran this month has targets."
              : "No shared targets on the engagements that ran this month."
          }
        />
      </Card>

      {chartMetric && series ? (
        <Card className="flex flex-col gap-3 break-inside-avoid">
          <CardTitle>{chartMetric.label} by day</CardTitle>
          <LineChart
            className="h-56 w-full sm:h-72"
            label={`${chartMetric.label} by day, ${monthLabel(view.month, locale)}.${inTable(paper)}`}
            name={chartMetric.label}
            labels={series.rows.map((r) => formatDay(r.from, locale))}
            values={series.rows.map((r) => r.values[chartMetric.key] ?? null)}
            emptyLabels={series.rows.map((r) => removedFor(removed, r.to))}
            unit={chartMetric.unit}
            currency={currency}
            locale={locale}
          />
          <ChartTable
            caption={`${chartMetric.label} by day, as a table`}
            head={["Day", chartMetric.label]}
            rows={series.rows.map((r) => [
              formatDay(r.from, locale),
              formatValue(r.values[chartMetric.key] ?? null, {
                unit: chartMetric.unit,
                currency,
                locale,
                approximate: isApproximate(chartMetric.key),
              }) ?? emptyLabel(removed, r.to),
            ])}
          />
        </Card>
      ) : null}
      <p className="text-xs text-muted">
        Prepared {formatDays(report.today, report.today, locale)} with Backcast. Days with no data
        show no value rather than zero.
      </p>
    </>
  );
}
