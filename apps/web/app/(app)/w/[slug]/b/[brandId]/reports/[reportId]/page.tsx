import { getBrand } from "@backcast/db";
import { brandDimensionNames } from "../../../../../../../../lib/lookups-data.ts";
import { readControlValues, readDefinition } from "@backcast/reporting";
import { Alert, Badge, Button } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { PrintButton, PrintInLight } from "../../../../../../../../components/print-button.tsx";
import { DuplicateReportButton } from "../../../../../../../../components/reports/report-dialogs.tsx";
import { ShareLinkCard } from "../../../../../../../../components/share-link-card.tsx";
import { ShareLinkButton } from "../../../../../../../../components/share-link-dialog.tsx";
import { SavedReportBody } from "../../../../../../../../components/reports/saved-report-body.tsx";
import { isClient, pageReader } from "../../../../../../../../lib/clients.ts";
import { appNow } from "../../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { todayIn } from "../../../../../../../../lib/overview.ts";
import {
  asksAllPages,
  filterChoices,
  runReportPages,
} from "../../../../../../../../lib/report-run.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { readOnly } from "../../../../../../../../lib/workspace-access.ts";
import { shownReport } from "../../../../../../../../lib/report-shown.ts";
import {
  canManageAllShareLinks,
  canShareReports,
} from "../../../../../../../../lib/share-link-forms.ts";
import { loadShareLinks } from "../../../../../../../../lib/share-links.ts";
import { canAddBrands } from "../../../../../../../../lib/tenancy-forms.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";
import { canShareNotes } from "../../../../../../../../lib/notes.ts";

export const metadata: Metadata = { title: "Report" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * A saved report (ADR 0019): its controls, its tabs, and the open tab's modules. Everything it
 * reads comes from the stored definition; the URL only picks the tab and the values of the
 * controls the report makes interactive. Targets are the shared ones unless the view asks for
 * internal ones too, as on the monthly report.
 */
export default async function SavedReportPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/reports/[reportId]">) {
  const { slug, brandId, reportId } = await params;
  if (!UUID.test(brandId) || !UUID.test(reportId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const query = await searchParams;
  const client = isClient(ctx.workspace.role);
  const reader = pageReader(ctx.workspace.role, one(query.internal) === "1");
  const internal = reader === "internal";
  const now = appNow();
  // A read-only workspace adds no notes from a chart.
  const writable = !client && (await readOnly(ctx.workspace)) === null;
  const data = await inWorkspace(
    ctx,
    async (tx, role) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      // The published version, or the draft of a report never published, labeled as one: which a
      // client (ADR 0060) never gets, as RLS shows them published reports only.
      const report = await shownReport(tx, brandId, reportId);
      if (!report) return null;
      const read = readDefinition(report.definition);
      // The brand's fields and lookups by name (ADR 0043).
      const names = await brandDimensionNames(tx, brandId);
      // This report's share links, as this member may see them (ADR 0020).
      const who = { workspaceId: ctx.workspace.id, userId: ctx.user.id, role };
      const links = await loadShareLinks(tx, who, brandId, now, reportId);
      if (!read.ok) return { brand, report, names, links, role, problems: read.problems } as const;
      const definition = read.definition;
      const today = todayIn(brand.reportingTimeZone, now);
      const values = readControlValues(definition.controls, one(query.c));
      const { all, pages } = await runReportPages(tx, {
        brandId,
        definition,
        tabId: one(query.tab),
        all: asksAllPages(one(query.pages)),
        values,
        today,
        now,
        reader,
      });
      const resolved = pages[0].resolved;
      const choices = await filterChoices(tx, { brandId, definition, resolved, now });
      return {
        brand,
        report,
        names,
        links,
        role,
        definition,
        all,
        pages,
        choices,
        problems: null,
      } as const;
    },
    { clients: "read" },
  );
  if (!data) notFound();
  const { brand, report, names, links } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const header = (
    <PageHeader
      eyebrow={
        <Link href={`${base}/reports`} className="underline-offset-2 hover:underline">
          {brand.name} · Reports
        </Link>
      }
      title={report.name}
      actions={
        client ? (
          <PrintButton size="sm" />
        ) : (
          <>
            <Badge className="print:hidden">
              {report.version === null ? "Draft, not published" : `Version ${report.version}`}
            </Badge>
            <Button size="sm" variant="secondary" asChild className="print:hidden">
              <Link href={`${base}/reports/${report.id}/edit`}>Edit</Link>
            </Button>
            <div className="print:hidden">
              <ShareLinkButton
                slug={slug}
                brandId={brandId}
                target={{
                  kind: "saved_report",
                  reportId: report.id,
                  name: report.name,
                  published: report.version !== null,
                }}
                canShare={canShareReports(data.role)}
                today={todayIn(brand.reportingTimeZone, now)}
                sharingHref="#share-links"
                sharingLabel="Share links"
              />
            </div>
            <DuplicateReportButton
              slug={slug}
              brandId={brandId}
              reportId={report.id}
              name={report.name}
            />
            <PrintButton size="sm" />
          </>
        )
      }
    />
  );
  const shareLinks =
    links.length > 0 ? (
      <section
        id="share-links"
        aria-labelledby="share-links-heading"
        className="flex scroll-mt-20 flex-col gap-3 print:hidden"
      >
        <h2 id="share-links-heading" tabIndex={-1} className="text-base font-semibold">
          Share links
        </h2>
        <p className="text-sm text-text-2">
          {canManageAllShareLinks(data.role)
            ? "Every link to this report. Each shows the latest published version."
            : "The links you made to this report. Owners and admins see everyone's, and revoke them."}
        </p>
        <ul aria-label="Share links" className="flex flex-col gap-3">
          {links.map((l) => (
            <li key={l.linkId}>
              <ShareLinkCard
                link={l}
                slug={slug}
                brandId={brandId}
                timeZone={brand.reportingTimeZone}
                locale={locale}
                reportName={report.name}
              />
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  if (data.problems) {
    return (
      <>
        {header}
        <Alert tone="danger">This report can&apos;t be shown: {data.problems.join(" ")}</Alert>
        {shareLinks}
      </>
    );
  }
  const { definition, all, pages, choices } = data;
  const otherReader = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    const val = one(v);
    if (val !== undefined && k !== "internal") otherReader.set(k, val);
  }
  if (!internal) otherReader.set("internal", "1");

  return (
    <>
      {header}
      <PrintInLight />
      <SavedReportBody
        brand={brand}
        definition={definition}
        pages={pages}
        all={all}
        choices={choices}
        // Owners and admins name a lookup's values on the Fields page (ADR 0043).
        unnamedHref={canAddBrands(ctx.workspace.role) ? `${base}/fields?tab=lookups` : undefined}
        dimensions={names}
        locale={locale}
        picks={one(query.c)}
        internal={internal}
        internalToggle={client ? undefined : `?${otherReader.toString()}`}
        notes={
          writable
            ? { slug: ctx.workspace.slug, brandId: brand.id, canShare: canShareNotes(data.role) }
            : undefined
        }
        csvHref={(moduleId, tabId) => {
          const q = new URLSearchParams({ module: moduleId, tab: tabId });
          const c = one(query.c);
          if (c) q.set("c", c);
          if (internal) q.set("internal", "1");
          return `${base}/reports/${report.id}/csv?${q.toString()}`;
        }}
      />
      {shareLinks}
    </>
  );
}
