import { getBrand, listBrandConnections, listBrandFields, listReports } from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../../../../../../components/list.tsx";
import { NewReportButton } from "../../../../../../../components/reports/report-dialogs.tsx";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { reportBuilderEnabled } from "../../../../../../../lib/report-builder.ts";
import { START_ALL, startChoices } from "../../../../../../../lib/report-start.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Reports" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A brand's saved reports (ADR 0019), most recently saved first. Behind BACKCAST_REPORT_BUILDER. */
export default async function ReportsPage({ params }: PageProps<"/w/[slug]/b/[brandId]/reports">) {
  if (!reportBuilderEnabled()) notFound();
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const [reports, fields, connections] = await Promise.all([
      listReports(tx, brandId),
      listBrandFields(tx, brandId),
      listBrandConnections(tx, brandId),
    ]);
    const choices = startChoices(
      { brandType: brand.businessType, dimensions: fields.map((f) => f.key) },
      new Set(connections.filter((c) => c.inReports).map((c) => c.provider)),
    );
    return { brand, reports, choices };
  });
  if (!data) notFound();
  const { brand, reports, choices } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const saved = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}
          </Link>
        }
        title="Reports"
        actions={
          <NewReportButton
            slug={ctx.workspace.slug}
            brandId={brand.id}
            choices={choices}
            initial={START_ALL}
          />
        }
      />
      <p className="max-w-prose text-sm text-text-2">
        Reports you save for this brand: tabs of numbers, charts, tables and targets, with the date
        range and filters each report lets its readers change.
      </p>
      {reports.length > 0 ? (
        <LinkList label="Reports">
          {reports.map((r) => (
            <LinkListItem
              key={r.id}
              href={`${base}/reports/${r.id}`}
              name={r.name}
              detail={`Saved ${saved.format(r.updatedAt)}${r.updatedBy ? ` by ${r.updatedBy}` : ""}`}
            />
          ))}
        </LinkList>
      ) : (
        <EmptyState title="No reports yet">
          Make one with New report, or use the monthly report on the Report tab.
        </EmptyState>
      )}
    </>
  );
}
