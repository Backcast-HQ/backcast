import { getBrand, listBrandConnections, shopifyConnectionsToReconnect } from "@backcast/db";
import { customMetricSources } from "@backcast/semantic";
import { Badge, Button, Card, cn } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AddedConnections } from "../../../../../../../components/added-connections.tsx";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { ConnectionSwitch } from "../../../../../../../components/connection-switch.tsx";
import { ConnectionsDown } from "../../../../../../../components/connections-down.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { PlatformTile } from "../../../../../../../components/list.tsx";
import { RemoveConnection } from "../../../../../../../components/remove-connection.tsx";
import { ShopifyReconnect } from "../../../../../../../components/shopify-reconnect.tsx";
import { SyncErrorNote } from "../../../../../../../components/sync-error.tsx";
import { BackfillButton } from "../../../../../../../components/backfill-button.tsx";
import { SyncNow } from "../../../../../../../components/sync-now.tsx";
import {
  addedConnections,
  addedMessage,
  ADDED_PARAM,
} from "../../../../../../../lib/added-connections.ts";
import {
  canManageConnections,
  connectionState,
  firstSyncNote,
  downConnections,
  formatInstant,
  lastError,
  loginNote,
  providerName,
  shopifyReconnectHref,
  shopifyReconnectOpen,
  streamName,
  streamState,
  syncBlocked,
  tokenExpiryNote,
} from "../../../../../../../lib/connections.ts";
import {
  CUSTOM_DATA_PROVIDERS,
  providerSetup,
  WORKER_PROVIDERS,
} from "../../../../../../../lib/connectors.ts";
import { daysZone, otherDaysNote, otherDaysZone } from "../../../../../../../lib/days-zone.ts";
import { feedsByConnection } from "../../../../../../../lib/custom-metrics.ts";
import { listOf } from "../../../../../../../lib/notices.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { formatDays, todayIn } from "../../../../../../../lib/overview.ts";
import { getVault } from "../../../../../../../lib/db.ts";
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
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/connections">) {
  const { slug, brandId } = await params;
  const { [ADDED_PARAM]: addedParam } = await searchParams;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const connections = await listBrandConnections(tx, brandId);
    const custom = connections.some((c) => CUSTOM_DATA_PROVIDERS.has(c.provider));
    // Only owners and admins can reconnect, so only they are told to, and only their pages
    // open credentials to look.
    const reconnect =
      canManageConnections(role) && shopifyReconnectOpen(appNow())
        ? await shopifyConnectionsToReconnect(tx, getVault(), { brandId })
        : [];
    return {
      brand,
      role,
      connections,
      reconnect: new Set(reconnect),
      feeds: feedsByConnection(custom ? await customMetricSources(tx, brandId) : []),
    };
  });
  if (!data) notFound();
  const { brand, connections, feeds, reconnect } = data;
  const editable = canManageConnections(data.role);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const zone = brand.reportingTimeZone;
  const today = todayIn(zone, appNow());
  // Just added: the list keeps its order, so these are marked and brought into view.
  const added = addedConnections(addedParam, connections);
  const isNew = new Set(added.map((c) => c.id));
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
      {added[0] ? (
        <AddedConnections firstId={added[0].id} message={addedMessage(added.map((c) => c.name))} />
      ) : null}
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
            const setup = providerSetup(c.provider);
            const expiry = setup?.tokenExpiry
              ? tokenExpiryNote(c, setup.name, appNow(), zone, locale)
              : null;
            const connector = setup?.connector;
            const days = {
              zone: (connector && daysZone(connector, c.accountTimeZone)) ?? c.accountTimeZone,
              other: connector ? otherDaysZone(connector, c.accountTimeZone, zone) : null,
            };
            return (
              // Health links here by this id.
              <li key={c.id} id={id} className="scroll-mt-20">
                <Card className={cn("flex flex-col gap-4", isNew.has(c.id) && "connection-added")}>
                  <div className="flex items-start gap-3">
                    <PlatformTile provider={c.provider} name={providerName(c.provider)} size={36} />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <h2
                        id={`${id}-name`}
                        // Just added, it takes focus on arrival (AddedConnections).
                        tabIndex={isNew.has(c.id) ? -1 : undefined}
                        className="text-base font-semibold break-words"
                      >
                        {c.name}
                      </h2>
                      <p className="text-xs break-all text-muted">
                        {providerName(c.provider)} · {c.externalAccountId}
                      </p>
                      <p className="text-xs text-text-2">
                        {days.zone?.replaceAll("_", " ") ?? "No time zone"} ·{" "}
                        {c.accountCurrency ?? "No currency"}
                      </p>
                      {days.other ? (
                        // Said here once, not on every chart (ADR 0028).
                        <p className="text-xs text-text-2">
                          {otherDaysNote(days.other)} {setup?.zoneHelp ?? null}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {isNew.has(c.id) ? <Badge tone="info">New</Badge> : null}
                      <Badge tone={state.tone}>{state.label}</Badge>
                    </div>
                  </div>
                  {error ? (
                    <SyncErrorNote
                      error={error}
                      provider={c.provider}
                      timeZone={zone}
                      locale={locale}
                    />
                  ) : null}
                  {error?.code === "platform_refused" && c.provider === "klaviyo" && editable ? (
                    // Klaviyo refuses to report without a conversion metric, and an account with
                    // no Placed Order has none until one is chosen.
                    <p className="text-sm text-text-2">
                      If this account has no Placed Order metric,{" "}
                      <Link
                        href={`${base}/connections/${c.id}/conversion-metric`}
                        className="text-action underline underline-offset-2"
                      >
                        choose its conversion metric
                      </Link>
                      .
                    </p>
                  ) : null}
                  {loginNote(c) ? <p className="text-sm text-text-2">{loginNote(c)}</p> : null}
                  {expiry ? (
                    // A pasted token made to expire (Recharge, ADR 0048), warned of a week ahead.
                    <p
                      className={expiry.soon ? "text-sm text-warning-text" : "text-xs text-text-2"}
                    >
                      {expiry.text}
                    </p>
                  ) : null}
                  {firstSyncNote(c, WORKER_PROVIDERS) ? (
                    <p className="text-sm text-text-2">{firstSyncNote(c, WORKER_PROVIDERS)}</p>
                  ) : null}
                  {reconnect.has(c.id) ? (
                    <ShopifyReconnect
                      href={shopifyReconnectHref(base, c.externalAccountId)}
                      name={c.name}
                    />
                  ) : null}
                  {CUSTOM_DATA_PROVIDERS.has(c.provider) ? (
                    <section
                      aria-labelledby={`${id}-name ${id}-feeds`}
                      className="flex flex-col gap-2 border-t border-sunken pt-3"
                    >
                      <h3 id={`${id}-feeds`} className="text-xs font-medium text-muted">
                        Feeds
                      </h3>
                      {(feeds.get(c.id) ?? []).length === 0 ? (
                        <p className="text-sm text-text-2">
                          No custom metrics yet. After a sync, each number column is one, named
                          after its header (such as <code className="font-mono">custom.spend</code>
                          ).
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-2">
                          {(feeds.get(c.id) ?? []).map((f) => (
                            <li key={f.metric} className="flex flex-col gap-0.5">
                              <span className="flex flex-wrap items-baseline gap-x-2">
                                <code className="font-mono text-sm break-all">{f.metric}</code>
                                <span className="text-xs break-words text-muted">
                                  from “{f.header}”
                                </span>
                              </span>
                              {f.summedWith.length > 0 ? (
                                <span className="text-xs break-words text-text-2">
                                  Summed with {listOf(f.summedWith)}. Check they count in the same
                                  currency or unit.
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="text-xs text-muted">
                        The query API reads custom metrics. Dashboards can&apos;t show them yet.
                      </p>
                    </section>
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
                          const ss = streamState(s, { noLogin: c.logins.linked === 0 });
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
                    <div className="flex flex-wrap items-start gap-2 border-t border-sunken pt-3">
                      {c.provider === "klaviyo" ? (
                        <Button asChild variant="secondary" size="sm">
                          {/* A label, not hidden text: the button is a flex box, which would part
                              the name's words with a space. Starts with the visible words. */}
                          <Link
                            href={`${base}/connections/${c.id}/conversion-metric`}
                            aria-label={`Conversion metric: ${c.name}`}
                          >
                            Conversion metric
                          </Link>
                        </Button>
                      ) : null}
                      {c.provider === "semrush" ? (
                        <Button asChild variant="secondary" size="sm">
                          <Link
                            href={`${base}/connections/${c.id}/seo`}
                            aria-label={`SEO settings: ${c.name}`}
                          >
                            SEO settings
                          </Link>
                        </Button>
                      ) : null}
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
