import { getBrand } from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { PrintInLight } from "../../../../../../../components/print-button.tsx";
import { ReportBody } from "../../../../../../../components/report-body.tsx";
import { ReportControls } from "../../../../../../../components/report-controls.tsx";
import { ShareLinkButton } from "../../../../../../../components/share-link-dialog.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { todayIn } from "../../../../../../../lib/overview.ts";
import { monthLabel, parseReportView, recentMonths } from "../../../../../../../lib/report.ts";
import { loadReport } from "../../../../../../../lib/report-data.ts";
import { reportBuilderEnabled } from "../../../../../../../lib/report-builder.ts";
import { SaveMonthlyButton } from "../../../../../../../components/reports/report-dialogs.tsx";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Report" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const { brand } = report;
  return (
    <>
      <PageHeader
        eyebrow={brand.name}
        title={`Report: ${monthLabel(view.month, locale)}`}
        actions={
          reportBuilderEnabled() ? (
            <SaveMonthlyButton
              slug={ctx.workspace.slug}
              brandId={brand.id}
              month={view.month}
              name={`Report: ${monthLabel(view.month, locale)}`}
            />
          ) : null
        }
      />
      <PrintInLight />
      <ReportControls
        view={view}
        months={recentMonths(report.today)}
        locale={locale}
        share={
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
        }
      />
      <ReportBody report={report} view={view} locale={locale} />
    </>
  );
}
