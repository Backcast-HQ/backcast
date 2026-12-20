import { SEMRUSH_DATABASES } from "@backcast/connector-semrush";
import { getBrand, getConnectionSettings, getSeoCompetitors, trackedKeywords } from "@backcast/db";
import { Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../../components/app-shell.tsx";
import { SeoSettingsForm } from "../../../../../../../../../components/seo-settings-form.tsx";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import { pickLocale } from "../../../../../../../../../lib/locale.ts";
import { unitEstimateWords } from "../../../../../../../../../lib/seo-settings.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "SEO settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A Semrush connection's SEO settings (ADR 0022): the market its domain figures are read from,
 * the competitor domains saved on the brand, which every SEO connection of the brand reads, and
 * what reading them costs in API units. Owners and admins only.
 */
export default async function SeoSettingsPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/connections/[connectionId]/seo">) {
  const { slug, brandId, connectionId } = await params;
  if (!UUID.test(brandId) || !UUID.test(connectionId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const brand = await getBrand(tx, brandId);
    const connection = await getConnectionSettings(tx, brandId, connectionId);
    if (!brand || connection?.provider !== "semrush") return null;
    return {
      brand,
      connection,
      competitors: await getSeoCompetitors(tx, brandId),
      tracked: await trackedKeywords(tx, connectionId),
    };
  });
  if (!found) notFound();
  const { brand, connection, competitors, tracked } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);
  const domain = typeof connection.config.domain === "string" ? connection.config.domain : "";
  const market = typeof connection.config.market === "string" ? connection.config.market : "us";
  const locale = pickLocale((await headers()).get("accept-language"));
  const estimate = unitEstimateWords(
    {
      competitors: competitors.filter((d) => d !== domain).length,
      keywords: tracked.keywords,
      campaigns: tracked.campaigns,
    },
    locale,
  );

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title="SEO settings"
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <p className="text-xs text-muted">
          Semrush domain: <span className="break-words text-text-2">{domain}</span>
        </p>
        <SeoSettingsForm
          slug={ctx.workspace.slug}
          brandId={brand.id}
          connectionId={connection.id}
          markets={SEMRUSH_DATABASES.map(([code, region]) => ({ code, region }))}
          market={market}
          competitors={competitors.join("\n")}
          estimate={estimate}
        />
      </Card>
    </>
  );
}
