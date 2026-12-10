import { listBrandConnections } from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { ConnectionsDown } from "../../../../../../components/connections-down.tsx";
import { OverviewBody } from "../../../../../../components/overview-body.tsx";
import { ShareLinkButton } from "../../../../../../components/share-link-dialog.tsx";
import { ViewControls } from "../../../../../../components/view-controls.tsx";
import { appNow } from "../../../../../../lib/clock.ts";
import { downConnections } from "../../../../../../lib/connections.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import { loadOverview } from "../../../../../../lib/overview-data.ts";
import { COMPARES, parseView, RANGES, todayIn, viewQuery } from "../../../../../../lib/overview.ts";
import { shareLinksEnabled } from "../../../../../../lib/share-link-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Overview" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const { brand } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);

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
      <OverviewBody
        data={data}
        view={view}
        locale={locale}
        tileHref={(key) => `${base}${viewQuery({ ...view, metric: key })}`}
      />
    </>
  );
}
