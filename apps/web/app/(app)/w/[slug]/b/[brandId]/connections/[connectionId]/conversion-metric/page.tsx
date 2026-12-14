import { getBrand, getConnectionSettings } from "@backcast/db";
import { Alert, Card } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { PageHeader } from "../../../../../../../../../components/app-shell.tsx";
import { ConversionMetricForm } from "../../../../../../../../../components/conversion-metric-form.tsx";
import { failureMessage } from "../../../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../../lib/connections.ts";
import {
  metricChoices,
  type MetricChoices,
} from "../../../../../../../../../lib/klaviyo-metrics.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Conversion metric" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A Klaviyo connection's conversion metric: the account's metrics, listed fresh with one of the
 * connection's keys, to pick the one its reports count. Owners and admins only.
 */
export default async function ConversionMetricPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/connections/[connectionId]/conversion-metric">) {
  const { slug, brandId, connectionId } = await params;
  if (!UUID.test(brandId) || !UUID.test(connectionId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) => {
    if (!canManageConnections(role)) return null;
    const [brand, connection] = await Promise.all([
      getBrand(tx, brandId),
      getConnectionSettings(tx, brandId, connectionId),
    ]);
    return brand && connection?.provider === "klaviyo" ? { brand, connection } : null;
  });
  if (!found) notFound();
  const { brand, connection } = found;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}/connections`);

  let choices: MetricChoices | null = null;
  let error: string | null = null;
  try {
    choices = await metricChoices(connectDeps(ctx), connection.loginIds);
  } catch (e) {
    unstable_rethrow(e);
    logFailure("list metrics", "klaviyo", e);
    error = failureMessage(e, "Klaviyo");
  }
  const chosen =
    typeof connection.config.conversionMetricId === "string"
      ? connection.config.conversionMetricId
      : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}: connections
          </Link>
        }
        title="Conversion metric"
      />
      <Card className="flex max-w-xl flex-col gap-4">
        <p className="text-xs text-muted">
          Klaviyo account: <span className="break-words text-text-2">{connection.name}</span>
        </p>
        {error || !choices ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : (
          <>
            {choices.fallback ? null : (
              <Alert tone="warning">
                This account has no Placed Order metric, so Klaviyo can&apos;t report on it until
                you choose the metric that counts its orders.
              </Alert>
            )}
            <ConversionMetricForm
              slug={ctx.workspace.slug}
              brandId={brand.id}
              connectionId={connection.id}
              metrics={choices.metrics}
              fallback={choices.fallback?.id ?? null}
              chosen={chosen}
            />
          </>
        )}
      </Card>
    </>
  );
}
