import { getBrand } from "@backcast/db";
import { brandDimensionNames } from "../../../../../../../../../lib/lookups-data.ts";
import { isDataModule, readControlValues, readDefinition } from "@backcast/reporting";
import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import { autoTitle } from "../../../../../../../../../components/reports/report-modules.tsx";
import { pageReader } from "../../../../../../../../../lib/clients.ts";
import { appNow } from "../../../../../../../../../lib/clock.ts";
import { todayIn } from "../../../../../../../../../lib/overview.ts";
import { csvFileName, moduleCsv } from "../../../../../../../../../lib/report-csv.ts";
import { runReportTab } from "../../../../../../../../../lib/report-run.ts";
import {
  dimensionLabel,
  fileLabel,
  metricInfo,
  metricNames,
} from "../../../../../../../../../lib/report-view.ts";
import { shownReport } from "../../../../../../../../../lib/report-shown.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One module of a saved report as CSV, for the tab and control picks the view has: the same
 * queries the page runs, so the file matches what's on screen. Shared targets only unless the
 * view includes internal ones, as on the page. A client (ADR 0060) gets a published report's.
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext<"/w/[slug]/b/[brandId]/reports/[reportId]/csv">,
) {
  const { slug, brandId, reportId } = await params;
  if (!UUID.test(brandId) || !UUID.test(reportId)) notFound();
  const search = request.nextUrl.searchParams;
  const moduleId = search.get("module") ?? "";
  const ctx = await requireWorkspace(slug);
  // A workspace scheduled for deletion is locked (ADR 0039).
  if (ctx.workspace.deleteAfter) notFound();
  const now = appNow();
  const reader = pageReader(ctx.workspace.role, search.get("internal") === "1");
  const file = await inWorkspace(
    ctx,
    async (tx) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      // The version the report's page shows: published, or the draft before the first publish.
      const report = await shownReport(tx, brandId, reportId);
      if (!report) return null;
      const read = readDefinition(report.definition);
      if (!read.ok) return null;
      const tab = read.definition.tabs.find((t) =>
        t.modules.some((m) => m.ok && m.module.id === moduleId),
      );
      if (!tab) return null;
      const run = await runReportTab(tx, {
        brandId,
        definition: read.definition,
        tabId: tab.id,
        values: readControlValues(read.definition.controls, search.get("c") ?? undefined),
        today: todayIn(brand.reportingTimeZone, now),
        now,
        reader,
      });
      const found = run.modules.find((m) => m.kind === "ready" && m.module.id === moduleId);
      if (!found || found.kind !== "ready" || !isDataModule(found.module)) return null;
      const main = found.answers.main;
      if (!main?.ok) return null;
      const totals = found.answers.totals;
      const names = await brandDimensionNames(tx, brandId);
      const shown = found.module;
      const answered = Object.values(found.answers).flatMap((a) => (a?.ok ? [a.response] : []));
      const title =
        shown.title ??
        autoTitle(shown, {
          currency: brand.reportingCurrency,
          timeZone: brand.reportingTimeZone,
          internal: false,
          dimensions: names,
          metrics: metricNames(answered),
        });
      const body = moduleCsv(shown, main.response, {
        totals: totals?.ok ? totals.response : undefined,
        cells: found.answers.cells?.ok ? found.answers.cells.response : undefined,
        columnTotals: found.answers.column_totals?.ok
          ? found.answers.column_totals.response
          : undefined,
        // Each column says its source, and a custom metric is named by its answer (ADR 0042).
        metricLabel: (key) => fileLabel(metricInfo(key, undefined, metricNames(answered))),
        dimensionLabel: (key) => dimensionLabel(key, names),
      });
      // A pivot whose columns didn't answer has no file, rather than a different one.
      if (body === null) return null;
      return { name: csvFileName(`${report.name} ${title}`), body };
    },
    { clients: "read" },
  );
  if (!file) notFound();
  return new Response(file.body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "cache-control": "private, no-store",
    },
  });
}
