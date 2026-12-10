import { listBrandConnections } from "@backcast/db";
import { getMetric, type MetricDefinition } from "@backcast/semantic";
import { Alert, Card, CardTitle, formatValue, LineChart } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { ConnectionsDown } from "../../../../../../components/connections-down.tsx";
import { KpiTile } from "../../../../../../components/kpi-tile.tsx";
import { ShareLinkButton } from "../../../../../../components/share-link-dialog.tsx";
import { downConnections } from "../../../../../../lib/connections.ts";
import { ViewControls } from "../../../../../../components/view-controls.tsx";
import { appNow } from "../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { warningNotices } from "../../../../../../lib/notices.ts";
import { loadOverview } from "../../../../../../lib/overview-data.ts";
import {
  COMPARES,
  formatDay,
  formatDays,
  parseView,
  RANGES,
  todayIn,
  viewQuery,
} from "../../../../../../lib/overview.ts";
import { shareLinksEnabled } from "../../../../../../lib/share-link-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Overview" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function metric(key: string): MetricDefinition {
  const m = getMetric(key);
  if (!m) throw new Error(`${key} is not in the catalog`);
  return m;
}

/**
 * One brand's Overview: KPI tiles for the chosen complete days against a comparison, and one
 * metric by day. Everything reads through the semantic layer, in process, inside the workspace.
 */
export default async function OverviewPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const view = parseView(await searchParams);
  const locale = pickLocale((await headers()).get("accept-language"));

  const loaded = await inWorkspace(ctx, async (tx) => {
    const overview = await loadOverview(tx, brandId, view, appNow());
    return overview && { overview, connections: await listBrandConnections(tx, brandId) };
  });
  if (!loaded) notFound();
  const data = loaded.overview;
  const down = downConnections(loaded.connections);
  const { brand, tiles, totals, unbound, charted, series, granularity } = data;
  const { meta } = totals;
  const total = totals.rows[0]?.values ?? {};
  const previous = totals.compare_rows?.[0]?.values;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const notices = warningNotices(
    [...meta.warnings, ...(meta.compare_warnings ?? [])],
    (key) => getMetric(key)?.label ?? key,
    meta.time_zone,
  );
  const complete = meta.complete_through >= data.days.from;
  const shown = complete ? formatDays(data.days.from, meta.complete_through, locale) : null;
  const chartMetric = charted ? metric(charted) : null;
  const fmtOpts = chartMetric ? { unit: chartMetric.unit, currency: meta.currency, locale } : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link
            href={workspacePath(ctx.workspace.slug)}
            className="underline-offset-2 hover:underline"
          >
            Brands
          </Link>
        }
        title={brand.name}
      />
      <ConnectionsDown down={down} connectionsHref={`${base}/connections`} />
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <ViewControls view={view} />
        {shareLinksEnabled() ? (
          <ShareLinkButton
            slug={ctx.workspace.slug}
            brandId={brand.id}
            target={{
              kind: "brand_overview",
              range: view.range,
              compare: view.compare,
              metric: view.metric,
              summary:
                view.compare === "none"
                  ? RANGES[view.range]
                  : `${RANGES[view.range]}, compared with ${COMPARES[view.compare].toLowerCase()}`,
            }}
            today={todayIn(brand.reportingTimeZone, appNow())}
            sharingHref={`${base}/sharing`}
          />
        ) : null}
      </div>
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
              currency={meta.currency}
              locale={locale}
              href={unavailable ? undefined : `${base}${viewQuery({ ...view, metric: key })}`}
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
                          {formatValue(r.values[chartMetric.key] ?? null, fmtOpts) ?? "No data"}
                        </td>
                        {prev ? (
                          <td className="py-1.5 text-right">
                            {formatValue(prev.values[chartMetric.key] ?? null, fmtOpts) ??
                              "No data"}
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
