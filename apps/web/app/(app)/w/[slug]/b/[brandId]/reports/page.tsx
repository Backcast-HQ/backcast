import {
  getBrand,
  listBrandConnections,
  listBrandFields,
  listReports,
  listReportTemplates,
} from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../../../../../../components/list.tsx";
import { NewReportButton } from "../../../../../../../components/reports/report-dialogs.tsx";
import { TemplateList } from "../../../../../../../components/reports/template-dialogs.tsx";
import { ShareLinkCard } from "../../../../../../../components/share-link-card.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { hidesPeople, personName } from "../../../../../../../lib/demo-privacy.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { hostReportTemplates } from "../../../../../../../lib/plugins.ts";
import { START_ALL, startChoices } from "../../../../../../../lib/report-start.ts";
import { canManageTemplates } from "../../../../../../../lib/report-template-roles.ts";
import { templateChoices } from "../../../../../../../lib/report-templates.ts";
import { canManageAllShareLinks } from "../../../../../../../lib/share-link-forms.ts";
import { loadShareLinks } from "../../../../../../../lib/share-links.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Reports" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A brand's saved reports (ADR 0019), most recently saved first. */
export default async function ReportsPage({ params }: PageProps<"/w/[slug]/b/[brandId]/reports">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const [reports, fields, connections, templates] = await Promise.all([
      listReports(tx, brandId),
      listBrandFields(tx, brandId),
      listBrandConnections(tx, brandId),
      listReportTemplates(tx),
    ]);
    // Links made to the brand's old Report page or its Overview, before links were to saved
    // reports only (ADR 0020): they work until revoked, so they stay listed here, live ones first.
    const who = { workspaceId: ctx.workspace.id, userId: ctx.user.id, role };
    const older = (await loadShareLinks(tx, who, brandId, appNow())).filter(
      (l) => l.kind !== "saved_report",
    );
    return {
      older,
      role,
      brand,
      reports,
      fields,
      providers: new Set(connections.filter((c) => c.inReports).map((c) => c.provider)),
      templates,
      canManage: canManageTemplates(role),
      hide: hidesPeople(ctx.workspace.id, role),
    };
  });
  if (!data) notFound();
  const { brand, reports, fields, providers, templates, canManage, hide, older, role } = data;
  // Asked outside the transaction: a host may take up to REPORT_TEMPLATES_TIMEOUT_MS.
  const host = await hostReportTemplates(ctx.workspace, brand);
  const choices = startChoices(
    { brandType: brand.businessType, dimensions: fields.map((f) => f.key) },
    providers,
    templateChoices(templates, host),
  );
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
              badge={r.dashboard ? "Dashboard" : undefined}
              detail={`Saved ${saved.format(r.updatedAt)}${r.updatedBy ? ` by ${personName(r.updatedBy, hide)}` : ""}`}
            />
          ))}
        </LinkList>
      ) : (
        <EmptyState title="No reports yet">
          Make one with New report, from a starter such as Monthly report, or from a template.
        </EmptyState>
      )}
      {templates.length > 0 ? (
        <section aria-labelledby="your-templates" className="flex flex-col gap-3">
          <h2 id="your-templates" className="text-base font-semibold">
            Your templates
          </h2>
          <p className="max-w-prose text-sm text-text-2">
            Pages and reports saved in this workspace with Save as a template, offered under Start
            with when anyone here makes a report or a tab.
            {canManage ? "" : " Owners and admins can edit and delete them."}
          </p>
          <TemplateList
            slug={ctx.workspace.slug}
            brandId={brand.id}
            canManage={canManage}
            templates={templates.map((t) => ({
              id: t.id,
              kind: t.kind,
              name: t.name,
              purpose: t.purpose,
              detail: `Saved ${saved.format(t.updatedAt)}${t.updatedBy ? ` by ${personName(t.updatedBy, hide)}` : ""}`,
            }))}
          />
        </section>
      ) : null}
      {older.length > 0 ? (
        <section aria-labelledby="older-links" className="flex flex-col gap-3">
          <h2 id="older-links" className="text-base font-semibold">
            Older brand links
          </h2>
          <p className="max-w-prose text-sm text-text-2">
            Links made to this brand&apos;s monthly report or Overview before links were made from
            each report. They keep working until you revoke them; new ones are made from a
            report&apos;s Share.
            {canManageAllShareLinks(role) ? "" : " You see the ones you made."}
          </p>
          <ul aria-label="Older brand links" className="flex flex-col gap-3">
            {older.map((l) => (
              <li key={l.linkId}>
                <ShareLinkCard
                  link={{ ...l, madeBy: personName(l.madeBy, hide) }}
                  slug={ctx.workspace.slug}
                  brandId={brand.id}
                  timeZone={brand.reportingTimeZone}
                  locale={locale}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
