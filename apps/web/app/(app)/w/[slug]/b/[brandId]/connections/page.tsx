import { getBrand, listBrandConnections } from "@backcast/db";
import { Badge, Button, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { ConnectionSwitch } from "../../../../../../../components/connection-switch.tsx";
import { ConnectionsDown } from "../../../../../../../components/connections-down.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { InitialsTile } from "../../../../../../../components/list.tsx";
import { RemoveConnection } from "../../../../../../../components/remove-connection.tsx";
import { SyncErrorNote } from "../../../../../../../components/sync-error.tsx";
import { BackfillButton } from "../../../../../../../components/backfill-button.tsx";
import { SyncNow } from "../../../../../../../components/sync-now.tsx";
import {
  canManageConnections,
  connectionState,
  downConnections,
  formatInstant,
  lastError,
  providerName,
  streamName,
  streamState,
  syncBlocked,
} from "../../../../../../../lib/connections.ts";
import { CUSTOM_DATA_PROVIDERS, WORKER_PROVIDERS } from "../../../../../../../lib/connectors.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { formatDays, todayIn } from "../../../../../../../lib/overview.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Connections" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One brand's connections: each platform account, its zone and currency, how its streams are
 * syncing, and whether it loads data and counts in reports. Owners and admins can change the
 * switches; members see them. Account names come from the platforms and are shown as text only.
 */
export default async function ConnectionsPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/connections">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    return { brand, role, connections: await listBrandConnections(tx, brandId) };
  });
  if (!data) notFound();
  const { brand, connections } = data;
  const editable = canManageConnections(data.role);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const zone = brand.reportingTimeZone;
  const today = todayIn(zone, appNow());
  const add = editable ? (
    <Button asChild>
      <Link href={`${base}/connections/new`}>Add a connection</Link>
    </Button>
  ) : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}
          </Link>
        }
        title="Connections"
        actions={add}
      />
      <ConnectionsDown
        down={downConnections(connections)}
        connectionsHref={`${base}/connections`}
      />
      {connections.length === 0 ? (
        <EmptyState title="No connections yet" action={add}>
          Each platform account this brand reports from shows here, with how its data is syncing.
        </EmptyState>
      ) : (
        <ul aria-label="Connections" className="flex flex-col gap-3">
          {connections.map((c) => {
            const state = connectionState(c);
            const id = `connection-${c.id}`;
            const target = { slug: ctx.workspace.slug, brandId: brand.id, connectionId: c.id };
            const error = lastError(c);
            return (
              // Health links here by this id.
              <li key={c.id} id={id} className="scroll-mt-20">
                <Card className="flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <InitialsTile name={providerName(c.provider)} size={36} />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <h2 id={`${id}-name`} className="text-base font-semibold break-words">
                        {c.name}
                      </h2>
                      <p className="text-xs break-all text-muted">
                        {providerName(c.provider)} · {c.externalAccountId}
                      </p>
                      <p className="text-xs text-text-2">
                        {c.accountTimeZone?.replaceAll("_", " ") ?? "No time zone"} ·{" "}
                        {c.accountCurrency ?? "No currency"}
                      </p>
                    </div>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </div>
                  {error ? <SyncErrorNote error={error} timeZone={zone} locale={locale} /> : null}
                  {c.logins.ok === 0 ? (
                    <p className="text-sm text-text-2">
                      {c.logins.linked === 0
                        ? "No login reaches this account, so it can't sync."
                        : "Every login for this account needs signing in again, so it can't sync."}
                    </p>
                  ) : null}
                  {CUSTOM_DATA_PROVIDERS.has(c.provider) ? (
                    <p className="text-sm text-text-2">
                      Each number column is a custom metric, named after its header (such as{" "}
                      <code className="font-mono">custom.spend</code>), that the query API reads.
                      Dashboards can&apos;t show custom metrics yet.
                    </p>
                  ) : null}
                  {editable && !syncBlocked(c, WORKER_PROVIDERS) ? (
                    <div className="flex flex-col gap-2">
                      <SyncNow {...target} name={c.name} />
                      <BackfillButton {...target} name={c.name} today={today} />
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-3 border-t border-sunken pt-3">
                    <ConnectionSwitch
                      id={`${id}-enabled`}
                      label="Load new data"
                      help="Off pauses syncing. The data already loaded stays."
                      on={c.enabled}
                      editable={editable}
                      target={{ ...target, field: "enabled" }}
                    />
                    <ConnectionSwitch
                      id={`${id}-reports`}
                      label="Use in reports"
                      help="Off leaves this account out of every report and dashboard."
                      on={c.inReports}
                      editable={editable}
                      target={{ ...target, field: "inReports" }}
                    />
                  </div>
                  {c.streams.length > 0 ? (
                    <div className="flex flex-col gap-2 border-t border-sunken pt-3">
                      <h3 className="text-xs font-medium text-muted">Streams</h3>
                      <ul className="flex flex-col gap-2.5">
                        {c.streams.map((s) => {
                          const ss = streamState(s);
                          return (
                            <li
                              key={s.stream}
                              className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"
                            >
                              <div className="flex min-w-0 flex-col gap-0.5">
                                <span className="text-sm">{streamName(s.stream)}</span>
                                <span className="text-xs text-muted">
                                  {s.lastSuccessAt
                                    ? `Last synced ${formatInstant(s.lastSuccessAt, zone, locale)}`
                                    : "Never synced"}
                                  {s.completeThrough
                                    ? ` · complete through ${formatDays(s.completeThrough, s.completeThrough, locale)}`
                                    : ""}
                                </span>
                              </div>
                              <Badge tone={ss.tone}>{ss.label}</Badge>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                  {editable ? (
                    <div className="border-t border-sunken pt-3">
                      <RemoveConnection {...target} name={c.name} />
                    </div>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted">Times are in {zone.replaceAll("_", " ")}.</p>
    </>
  );
}
