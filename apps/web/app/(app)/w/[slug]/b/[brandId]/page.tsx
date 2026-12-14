import { sourcedMetricsEnabled } from "@backcast/core";
import { listBrandConnections } from "@backcast/db";
import { Alert, Button } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { BlendOffers } from "../../../../../../components/fields/blend-offers.tsx";
import { loadOffers } from "../../../../../../lib/blends-data.ts";
import { formatDays } from "../../../../../../lib/overview.ts";
import { canAddBrands } from "../../../../../../lib/tenancy-forms.ts";
import { acceptOffer, declineOffer } from "./fields/blend-actions.ts";
import { ConnectionsDown } from "../../../../../../components/connections-down.tsx";
import { PrintButton, PrintInLight } from "../../../../../../components/print-button.tsx";
import { SavedReportBody } from "../../../../../../components/reports/saved-report-body.tsx";
import { appNow } from "../../../../../../lib/clock.ts";
import { downConnections } from "../../../../../../lib/connections.ts";
import { loadDashboard } from "../../../../../../lib/dashboard.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { readOnly } from "../../../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Overview" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * One brand's Overview: its Dashboard, the saved report made for it from the `dashboard` starter
 * the first time anyone opens the brand, and edited like any report. The header and the banner for
 * connections that are down stay the Overview's own; the controls are the Dashboard's.
 */
export default async function OverviewPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const query = await searchParams;
  const internal = one(query.internal) === "1";
  const locale = pickLocale((await headers()).get("accept-language"));
  // A read-only workspace saves nothing: a brand with no Dashboard yet shows the starter unsaved.
  const make = (await readOnly(ctx.workspace)) === null;

  const loaded = await inWorkspace(ctx, async (tx) => {
    const dashboard = await loadDashboard(tx, {
      brandId,
      userId: ctx.user.id,
      make,
      now: appNow(),
      tabId: one(query.tab),
      picks: one(query.c),
      reader: internal ? "internal" : "shared",
    });
    if (!dashboard) return null;
    // The ready-made blends the brand is offered (ADR 0042), over the days the Dashboard shows.
    const offers =
      sourcedMetricsEnabled() && dashboard.ok
        ? await loadOffers(tx, brandId, dashboard.run.resolved.range.days, {
            now: appNow(),
            formatTime: new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: dashboard.brand.reportingTimeZone,
            }).format,
          })
        : [];
    return { dashboard, offers, connections: await listBrandConnections(tx, brandId) };
  });
  if (!loaded) notFound();
  const { dashboard } = loaded;
  const { brand, report } = dashboard;
  const down = downConnections(loaded.connections);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const otherReader = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    const val = one(v);
    if (val !== undefined && k !== "internal") otherReader.set(k, val);
  }
  if (!internal) otherReader.set("internal", "1");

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
        actions={
          <>
            {report ? (
              <Button size="sm" variant="secondary" asChild className="print:hidden">
                <Link href={`${base}/reports/${report.id}/edit`} aria-label="Edit the Dashboard">
                  Edit
                </Link>
              </Button>
            ) : null}
            <PrintButton size="sm" />
          </>
        }
      />
      <ConnectionsDown down={down} connectionsHref={`${base}/connections`} />
      <PrintInLight />
      {loaded.offers.length > 0 && dashboard.ok ? (
        <div className="print:hidden">
          <BlendOffers
            offers={loaded.offers}
            currency={brand.reportingCurrency}
            locale={locale}
            window={formatDays(
              dashboard.run.resolved.range.days.from,
              dashboard.run.resolved.range.days.to,
              locale,
            )}
            editable={make && canAddBrands(ctx.workspace.role)}
            accept={acceptOffer.bind(null, ctx.workspace.slug, brand.id)}
            decline={declineOffer.bind(null, ctx.workspace.slug, brand.id)}
            headingLevel={2}
            fieldsHref={`${base}/fields`}
          />
        </div>
      ) : null}
      {dashboard.ok ? (
        <SavedReportBody
          brand={brand}
          definition={dashboard.definition}
          pages={[dashboard.run]}
          all={false}
          choices={dashboard.choices}
          dimensions={dashboard.dimensions}
          locale={locale}
          picks={one(query.c)}
          internal={internal}
          internalToggle={`?${otherReader.toString()}`}
          csvHref={
            report
              ? (moduleId, tabId) => {
                  const q = new URLSearchParams({ module: moduleId, tab: tabId });
                  const c = one(query.c);
                  if (c) q.set("c", c);
                  if (internal) q.set("internal", "1");
                  return `${base}/reports/${report.id}/csv?${q.toString()}`;
                }
              : undefined
          }
        />
      ) : (
        <Alert tone="danger">
          The Dashboard can&apos;t be shown: {dashboard.problems.join(" ")}
        </Alert>
      )}
    </>
  );
}
