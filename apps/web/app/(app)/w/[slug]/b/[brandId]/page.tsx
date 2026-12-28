import { launcherFor } from "../../../../../../lib/assistant/panel.ts";
import { ownTitle } from "../../../../../../lib/page-title.ts";
import { listBrandConnections } from "@backcast/db";
import { Alert, Button } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { ConnectionsDown } from "../../../../../../components/connections-down.tsx";
import { PrintButton, PrintInLight } from "../../../../../../components/print-button.tsx";
import { SavedReportBody } from "../../../../../../components/reports/saved-report-body.tsx";
import { isClient, pageReader } from "../../../../../../lib/clients.ts";
import { appNow } from "../../../../../../lib/clock.ts";
import { downConnections } from "../../../../../../lib/connections.ts";
import { frameTitle } from "../../../../../../lib/frame-title.ts";
import { loadDashboard } from "../../../../../../lib/dashboard.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { readOnly } from "../../../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { canAddBrands } from "../../../../../../lib/tenancy-forms.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";
import { canShareNotes } from "../../../../../../lib/notes.ts";

export async function generateMetadata({
  params,
}: PageProps<"/w/[slug]/b/[brandId]">): Promise<Metadata> {
  const { slug, brandId } = await params;
  const launcher = await launcherFor(slug, brandId).catch(() => null);
  if (!launcher) return { title: "Overview" };
  const frame = (await frameTitle(slug)) ?? undefined;
  return { title: ownTitle("Overview", launcher.brand.name, frame) };
}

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
  const client = isClient(ctx.workspace.role);
  const reader = pageReader(ctx.workspace.role, one(query.internal) === "1");
  const internal = reader === "internal";
  const locale = pickLocale((await headers()).get("accept-language"));
  // A read-only workspace saves nothing, nor does a client's visit (ADR 0060): a brand with no
  // Dashboard yet shows the starter unsaved.
  const make = !client && (await readOnly(ctx.workspace)) === null;

  const loaded = await inWorkspace(
    ctx,
    async (tx) => {
      const dashboard = await loadDashboard(tx, {
        brandId,
        userId: ctx.user.id,
        make,
        now: appNow(),
        tabId: one(query.tab),
        picks: one(query.c),
        reader,
      });
      if (!dashboard) return null;
      // Which connections are down is the team's to know.
      return { dashboard, connections: client ? [] : await listBrandConnections(tx, brandId) };
    },
    { clients: "read" },
  );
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
            {report && !client ? (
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
      {dashboard.ok ? (
        <SavedReportBody
          brand={brand}
          definition={dashboard.definition}
          pages={[dashboard.run]}
          all={false}
          choices={dashboard.choices}
          unnamedHref={canAddBrands(ctx.workspace.role) ? `${base}/fields?tab=lookups` : undefined}
          dimensions={dashboard.dimensions}
          locale={locale}
          picks={one(query.c)}
          internal={internal}
          internalToggle={client ? undefined : `?${otherReader.toString()}`}
          overviewTab={dashboard.definition.tabs[0]?.id}
          notes={
            make
              ? {
                  slug: ctx.workspace.slug,
                  brandId: brand.id,
                  canShare: canShareNotes(ctx.workspace.role),
                }
              : undefined
          }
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
