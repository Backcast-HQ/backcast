import {
  getBrand,
  getReport,
  listBrandFields,
  listReportTemplates,
  waitingTemplateProposal,
} from "@backcast/db";
import {
  canDeleteReport,
  canDetachReports,
  canManageTemplates,
  canPublishReports,
} from "../../../../../../../../../lib/report-template-roles.ts";
import { listEngagements } from "@backcast/goals";
import { checkDefinition } from "@backcast/reporting";
import { Alert } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../../components/app-shell.tsx";
import { DeleteReportButton } from "../../../../../../../../../components/reports/report-dialogs.tsx";
import { ReportBuilder } from "../../../../../../../../../components/reports/report-builder.tsx";
import { hostReportTemplates } from "../../../../../../../../../lib/plugins.ts";
import { reportMetricOptions } from "../../../../../../../../../lib/report-metrics.ts";
import { BUILT_IN_BREAKDOWNS, dimensionLabel } from "../../../../../../../../../lib/report-view.ts";
import {
  pickerLookups,
  pickerPickedDimensions,
} from "../../../../../../../../../lib/lookups-data.ts";
import { starterTabs } from "../../../../../../../../../lib/report-start.ts";
import { starterContext } from "../../../../../../../../../lib/starter-sources.ts";
import { templateChoices } from "../../../../../../../../../lib/report-templates.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Edit report" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The report builder (ADR 0019) for one saved report. The metrics on offer are the catalog's and
 * the brand's custom ones; the dimensions are platform, campaign and the brand's fields.
 */
export default async function EditReportPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/reports/[reportId]/edit">) {
  const { slug, brandId, reportId } = await params;
  if (!UUID.test(brandId) || !UUID.test(reportId)) notFound();
  const ctx = await requireWorkspace(slug);
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const report = await getReport(tx, brandId, reportId);
    if (!report) return null;
    // One after another: a transaction's queries share one connection.
    const fields = await listBrandFields(tx, brandId);
    const lookups = await pickerLookups(tx, brandId);
    const picked = await pickerPickedDimensions(tx, brandId);
    const metrics = await reportMetricOptions(tx, brandId);
    const starters = await starterContext(tx, brand);
    const engagements = await listEngagements(tx, brandId);
    const templates = await listReportTemplates(tx);
    const waiting = await waitingTemplateProposal(tx, brandId, reportId);
    return {
      brand,
      report,
      fields,
      lookups,
      picked,
      metrics,
      starters,
      engagements,
      templates,
      role,
      waiting,
    };
  });
  if (!data) notFound();
  const {
    brand,
    report,
    fields,
    lookups,
    picked,
    metrics,
    starters,
    engagements,
    templates,
    role,
    waiting,
  } = data;
  // Asked outside the transaction: a host may take up to REPORT_TEMPLATES_TIMEOUT_MS.
  const host = await hostReportTemplates(ctx.workspace, brand);
  const tabs = templateChoices(templates, host).filter((t) => t.kind === "tab");
  const tabTemplates = tabs.map((t) => {
    const checked = checkDefinition(t.definition);
    return { ...t, definition: checked.ok ? checked.definition : t.definition };
  });
  // A proposal this release can't read isn't offered: History still has it.
  const proposed = waiting ? checkDefinition(waiting.definition) : null;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const viewHref = `${base}/reports/${report.id}`;
  const checked = checkDefinition(report.definition);
  const names = new Map(fields.map((f) => [f.key, f.label] as const));

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={`${base}/reports`} className="underline-offset-2 hover:underline">
            {brand.name} · Reports
          </Link>
        }
        title={`Edit ${report.name}`}
        actions={
          // The Dashboard goes only with its brand; a member deletes only their own unpublished one.
          !canDeleteReport(role, ctx.user.id, report) ? undefined : (
            <DeleteReportButton
              slug={ctx.workspace.slug}
              brandId={brand.id}
              reportId={report.id}
              name={report.name}
            />
          )
        }
      />
      {checked.ok ? (
        <ReportBuilder
          slug={ctx.workspace.slug}
          brandId={brand.id}
          reportId={report.id}
          initialName={report.name}
          initial={checked.definition}
          publishedVersion={report.publishedVersion}
          locked={report.template?.locked ?? false}
          linked={report.template !== null}
          proposal={
            waiting && proposed?.ok
              ? {
                  entryId: waiting.entryId,
                  version: waiting.version,
                  definition: proposed.definition,
                }
              : null
          }
          canDetach={report.template !== null && canDetachReports(role)}
          canPublish={canPublishReports(role)}
          canSaveTemplates={canManageTemplates(role)}
          dashboard={report.dashboard}
          loadedAt={report.updatedAt.toISOString()}
          viewHref={viewHref}
          brandType={brand.businessType}
          metrics={metrics}
          dimensions={[
            ...BUILT_IN_BREAKDOWNS.map((key) => ({ key, label: dimensionLabel(key) })),
            ...fields.map((f) => ({ key: f.key, label: dimensionLabel(f.key, names) })),
            // A source's own picked dimension under it (ADR 0044): "Form ID · Google Analytics 4".
            ...picked,
            // A lookup under its source (ADR 0043): "Form name · Google Analytics 4, from Event".
            ...lookups.map((l) => ({ key: l.key, label: l.label })),
          ]}
          engagements={engagements.map((e) => ({ key: e.id, label: e.name }))}
          starters={starterTabs(starters)}
          templates={tabTemplates.map(({ key, name, description, source, definition }) => ({
            key,
            name,
            description,
            source,
            definition,
          }))}
        />
      ) : (
        <Alert tone="danger">
          This report has settings this version of the builder can&apos;t edit:{" "}
          {checked.problems.join(" ")}
        </Alert>
      )}
    </>
  );
}
