import { getBrand, listBrandFields } from "@backcast/db";
import { RANGE_LABELS, readControlValues, readDefinition } from "@backcast/reporting";
import { Alert, Badge, Button, cn } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { PrintButton, PrintInLight } from "../../../../../../../../components/print-button.tsx";
import {
  COMPARE_LABELS,
  ReportControlsBar,
} from "../../../../../../../../components/reports/report-controls-bar.tsx";
import { DuplicateReportButton } from "../../../../../../../../components/reports/report-dialogs.tsx";
import { ModuleGrid } from "../../../../../../../../components/reports/report-modules.tsx";
import { appNow } from "../../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { formatDays, todayIn } from "../../../../../../../../lib/overview.ts";
import { reportBuilderEnabled } from "../../../../../../../../lib/report-builder.ts";
import { filterChoices, runReportTab } from "../../../../../../../../lib/report-run.ts";
import {
  comparedDays,
  dimensionLabel,
  valueLabel,
} from "../../../../../../../../lib/report-view.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { shownReport } from "../../../../../../../../lib/report-shown.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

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
  if (!reportBuilderEnabled()) notFound();
  const { slug, brandId, reportId } = await params;
  if (!UUID.test(brandId) || !UUID.test(reportId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const query = await searchParams;
  const internal = one(query.internal) === "1";
  const now = appNow();
  const data = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // The published version, or the draft of a report never published, labelled as one.
    const report = await shownReport(tx, brandId, reportId);
    if (!report) return null;
    const read = readDefinition(report.definition);
    const fields = await listBrandFields(tx, brandId);
    const names = new Map(fields.map((f) => [f.key, f.label] as const));
    if (!read.ok) return { brand, report, names, problems: read.problems } as const;
    const definition = read.definition;
    const today = todayIn(brand.reportingTimeZone, now);
    const values = readControlValues(definition.controls, one(query.c));
    const run = await runReportTab(tx, {
      brandId,
      definition,
      tabId: one(query.tab),
      values,
      today,
      now,
      reader: internal ? "internal" : "shared",
    });
    const choices = await filterChoices(tx, { brandId, definition, resolved: run.resolved, now });
    return { brand, report, names, definition, run, choices, problems: null } as const;
  });
  if (!data) notFound();
  const { brand, report, names } = data;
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
        <>
          <Badge className="print:hidden">
            {report.version === null ? "Draft, not published" : `Version ${report.version}`}
          </Badge>
          <Button size="sm" variant="secondary" asChild className="print:hidden">
            <Link href={`${base}/reports/${report.id}/edit`}>Edit</Link>
          </Button>
          <DuplicateReportButton
            slug={slug}
            brandId={brandId}
            reportId={report.id}
            name={report.name}
          />
          <PrintButton />
        </>
      }
    />
  );
  if (data.problems) {
    return (
      <>
        {header}
        <Alert tone="danger">This report can&apos;t be shown: {data.problems.join(" ")}</Alert>
      </>
    );
  }
  const { definition, run, choices } = data;
  const resolved = run.resolved;
  const dims = (key: string) => dimensionLabel(key, names);
  const current = Object.fromEntries(
    definition.controls.map((c) => {
      const value =
        c.type === "date_range"
          ? (readControlValues(definition.controls, one(query.c))[c.id] ?? c.default)
          : c.type === "compare"
            ? resolved.compare.value
            : (resolved.filters.find((f) => f.id === c.id)?.values ?? c.default);
      return [c.id, value];
    }),
  );
  const lockedText = Object.fromEntries(
    definition.controls
      .filter((c) => !c.interactive)
      .map((c) => {
        if (c.type === "date_range") {
          const days = formatDays(resolved.range.days.from, resolved.range.days.to, locale);
          const name = typeof c.default === "string" ? `${RANGE_LABELS[c.default]}, ` : "";
          return [c.id, `${c.label ?? "Dates"}: ${name}${days}`];
        }
        if (c.type === "compare") {
          return [c.id, `${c.label ?? "Compared with"}: ${COMPARE_LABELS[c.default]}`];
        }
        const picked = c.default.map((v) => valueLabel(c.dimension, v));
        return [
          c.id,
          `${c.label ?? dims(c.dimension)}: ${picked.length > 0 ? picked.join(", ") : "All"}`,
        ];
      }),
  );
  const options = Object.fromEntries(
    Object.entries(choices).map(([id, values]) => {
      const dimension = definition.controls.find((c) => c.id === id && c.type === "filter");
      const key = dimension && dimension.type === "filter" ? dimension.dimension : "";
      return [
        id,
        values
          .map((v) => ({ value: v, label: valueLabel(key, v) }))
          .sort((a, b) => a.label.localeCompare(b.label, locale)),
      ];
    }),
  );
  const dimensionNames = Object.fromEntries(
    definition.controls.flatMap((c) => (c.type === "filter" ? [[c.id, dims(c.dimension)]] : [])),
  );
  const tabHref = (tabId: string) => {
    const p = new URLSearchParams();
    p.set("tab", tabId);
    const c = one(query.c);
    if (c) p.set("c", c);
    if (internal) p.set("internal", "1");
    return `?${p.toString()}`;
  };
  const compared = comparedDays(run);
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
      {/* Keyed by the picks in the URL, so back, forward or a pasted link starts it afresh. */}
      <ReportControlsBar
        key={one(query.c) ?? ""}
        controls={definition.controls}
        current={current}
        options={options}
        dimensionNames={dimensionNames}
        lockedText={lockedText}
      />
      <p className="text-sm text-text-2">
        {formatDays(resolved.range.days.from, resolved.range.days.to, locale)}
        {compared ? ` compared with ${formatDays(compared.from, compared.to, locale)}` : null}
        <span className="text-muted">
          {" "}
          · {brand.reportingCurrency} · {brand.reportingTimeZone.replaceAll("_", " ")}
          {internal ? " · Includes internal targets" : ""}
        </span>{" "}
        <Link
          href={`?${otherReader.toString()}`}
          className="text-action underline underline-offset-2 print:hidden"
        >
          {internal ? "Show shared targets only" : "Include internal targets"}
        </Link>
      </p>
      {definition.tabs.length > 1 ? (
        <nav
          aria-label="Report tabs"
          className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 print:hidden"
        >
          <ul className="flex min-w-max gap-1 border-b border-border">
            {definition.tabs.map((t) => {
              const active = t.id === run.tab.id;
              return (
                <li key={t.id}>
                  <Link
                    href={tabHref(t.id)}
                    scroll={false}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "-mb-px flex h-11 items-center border-b-2 px-3 text-sm",
                      active
                        ? "border-action font-semibold text-text"
                        : "border-transparent text-text-2 hover:text-text",
                    )}
                  >
                    {t.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
      <h2 className="sr-only">{run.tab.name}</h2>
      <ModuleGrid
        runs={run.modules}
        ctx={{
          currency: brand.reportingCurrency,
          timeZone: brand.reportingTimeZone,
          locale,
          internal,
          dimensions: names,
          csvHref: (moduleId) => {
            const q = new URLSearchParams({ module: moduleId, tab: run.tab.id });
            const c = one(query.c);
            if (c) q.set("c", c);
            if (internal) q.set("internal", "1");
            return `${base}/reports/${report.id}/csv?${q.toString()}`;
          },
        }}
      />
      <p className="text-xs text-muted">
        Prepared with Backcast. Days with no data show no value rather than zero.
      </p>
    </>
  );
}
