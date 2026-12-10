import { getBrand } from "@backcast/db";
import { getMetric, type MetricDefinition } from "@backcast/semantic";
import { Alert, Badge, Card, CardTitle, formatValue, LineChart } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { PrintInLight } from "../../../../../../../components/print-button.tsx";
import { ReportControls } from "../../../../../../../components/report-controls.tsx";
import { ShareLinkButton } from "../../../../../../../components/share-link-dialog.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { formatSpan } from "../../../../../../../lib/goals.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { warningNotices } from "../../../../../../../lib/notices.ts";
import { formatDay, formatDays, todayIn } from "../../../../../../../lib/overview.ts";
import {
  describeChange,
  monthLabel,
  monthLastYear,
  parseReportView,
  previousMonth,
  recentMonths,
  shortMonth,
} from "../../../../../../../lib/report.ts";
import { loadReport } from "../../../../../../../lib/report-data.ts";
import {
  describeProgress,
  describeTarget,
  STATUS_LABELS,
} from "../../../../../../../lib/targets.ts";
import { shareLinksEnabled } from "../../../../../../../lib/share-link-forms.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Report" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function metric(key: string): MetricDefinition {
  const m = getMetric(key);
  if (!m) throw new Error(`${key} is not in the catalog`);
  return m;
}

/**
 * A brand's report for one complete month: its headline numbers against the month before and the
 * same month last year, how each target did, and one metric by day. Shared targets only unless the
 * view asks for internal ones too. Laid out to print, or save as a PDF, as it stands.
 */
export default async function ReportPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/report">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const now = appNow();
  const query = await searchParams;
  const data = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const view = parseReportView(query, todayIn(brand.reportingTimeZone, now));
    const report = await loadReport(tx, brandId, view, now);
    return report ? { view, report } : null;
  });
  if (!data) notFound();
  const { view, report } = data;
  const { brand, month, previous, lastYear, tiles, unbound, charted, series } = report;
  const currency = month.meta.currency;
  const values = month.rows[0]?.values ?? {};
  const partial = month.meta.complete_through < report.span.to;
  // Only whole months are compared: a month that hasn't synced through its end, this one or the
  // one it's set against, would read as a fall that didn't happen.
  const before = report.previousComplete && !partial ? (previous.rows[0]?.values ?? {}) : {};
  const yearAgo = report.lastYearComplete && !partial ? (lastYear.rows[0]?.values ?? {}) : {};
  const notices = warningNotices(
    month.meta.warnings,
    (key) => getMetric(key)?.label ?? key,
    month.meta.time_zone,
  );
  const chartMetric = charted ? metric(charted) : null;

  return (
    <>
      <PageHeader eyebrow={brand.name} title={`Report: ${monthLabel(view.month, locale)}`} />
      <PrintInLight />
      <ReportControls
        view={view}
        months={recentMonths(report.today)}
        locale={locale}
        share={
          shareLinksEnabled() ? (
            <ShareLinkButton
              slug={ctx.workspace.slug}
              brandId={brand.id}
              target={{
                kind: "brand_report",
                month: view.month,
                monthLabel: monthLabel(view.month, locale),
              }}
              today={report.today}
              sharingHref={workspacePath(ctx.workspace.slug, `/b/${brand.id}/sharing`)}
            />
          ) : null
        }
      />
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
                const opts = { unit: m.unit, currency, locale };
                return (
                  <tr key={key} className="border-t border-sunken">
                    <th scope="row" className="py-2 font-normal">
                      {m.label}
                    </th>
                    <td className="tabular py-2 pl-2 text-right font-mono whitespace-nowrap">
                      {unbound.has(key)
                        ? "No source yet"
                        : (formatValue(values[key] ?? null, opts) ?? "No data")}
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
        {report.engagements.length === 0 ? (
          <p className="text-sm text-text-2">
            {view.internal
              ? "No engagement that ran this month has targets."
              : "No shared targets on the engagements that ran this month."}
          </p>
        ) : (
          report.engagements.map(({ engagement, targets }) => (
            <section
              key={engagement.id}
              className="flex flex-col gap-2"
              aria-label={engagement.name}
            >
              <h3 className="text-sm font-semibold">
                {engagement.name}{" "}
                <span className="font-normal text-muted">
                  {formatSpan(engagement.startsOn, engagement.endsOn, locale)}
                </span>
              </h3>
              <ul className="divide-y divide-sunken">
                {targets.map((t) => {
                  const p = report.progress.get(t.id);
                  const status = p?.kind === "measured" ? STATUS_LABELS[p.progress.status] : null;
                  return (
                    <li key={t.id} className="flex flex-col gap-1 py-2 text-sm">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 font-medium">
                          {describeTarget(t, currency, locale)}
                        </span>
                        {t.visibility === "internal" ? <Badge>Internal</Badge> : null}
                      </span>
                      {p ? (
                        <span className="flex flex-wrap items-center gap-2 text-[13px] text-text-2">
                          {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
                          {describeProgress(p, t, currency, locale)}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </Card>

      {chartMetric && series ? (
        <Card className="flex flex-col gap-3 break-inside-avoid">
          <CardTitle>{chartMetric.label} by day</CardTitle>
          <LineChart
            className="h-56 w-full sm:h-72"
            label={`${chartMetric.label} by day, ${monthLabel(view.month, locale)}.`}
            name={chartMetric.label}
            labels={series.rows.map((r) => formatDay(r.from, locale))}
            values={series.rows.map((r) => r.values[chartMetric.key] ?? null)}
            unit={chartMetric.unit}
            currency={currency}
            locale={locale}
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
