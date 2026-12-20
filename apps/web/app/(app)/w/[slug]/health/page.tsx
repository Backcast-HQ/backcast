import {
  heldLiveIdPasses,
  listWorkspaceConnections,
  type HeldLiveIdPass,
  shopifyConnectionsToReconnect,
  type WorkspaceConnection,
} from "@backcast/db";
import { Badge, cn } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { PageHeader } from "../../../../../components/app-shell.tsx";
import { ConnectionSwitch } from "../../../../../components/connection-switch.tsx";
import { EmptyState } from "../../../../../components/empty-state.tsx";
import { PlatformTile } from "../../../../../components/list.tsx";
import { ShopifyReconnect } from "../../../../../components/shopify-reconnect.tsx";
import { SyncErrorNote } from "../../../../../components/sync-error.tsx";
import { BackfillButton } from "../../../../../components/backfill-button.tsx";
import { HealthRow as HealthRowShell } from "../../../../../components/health-actions.tsx";
import { LiveIdHold } from "../../../../../components/live-id-hold.tsx";
import { SyncNow } from "../../../../../components/sync-now.tsx";
import {
  canManageConnections,
  completeThrough,
  connectionState,
  formatInstant,
  HEALTH_FILTERS,
  HEALTH_PAGE_SIZE,
  healthFilter,
  healthHref,
  healthPage,
  inHealthFilter,
  pageSlice,
  lastError,
  lastSynced,
  loginNote,
  providerName,
  shopifyReconnectHref,
  shopifyReconnectOpen,
  syncBlocked,
  type HealthFilter,
} from "../../../../../lib/connections.ts";
import { WORKER_PROVIDERS } from "../../../../../lib/connectors.ts";
import { pickLocale } from "../../../../../lib/locale.ts";
import { formatDays, todayIn } from "../../../../../lib/overview.ts";
import { appNow } from "../../../../../lib/clock.ts";
import { getVault } from "../../../../../lib/db.ts";
import { inWorkspace, requireWorkspace } from "../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Health" };

const EMPTY: Record<Exclude<HealthFilter, "all">, { title: string; body: string }> = {
  failing: { title: "Nothing is failing", body: "Every connection's last sync went through." },
  login: {
    title: "Every login works",
    body: "No connection is waiting for someone to sign in to its platform again.",
  },
};

/**
 * Every connection in the workspace, across its brands, as a table: its state, when it last synced,
 * the day it's complete through and why it last failed. Filtered by `?show=` and paged by `?page=`.
 * Owners and admins open a row's actions to sync now or pause loading; everyone can open
 * the connection on its brand's page. Account and brand names are rendered as text only.
 */
export default async function HealthPage({ params, searchParams }: PageProps<"/w/[slug]/health">) {
  const { slug } = await params;
  const query = await searchParams;
  const show = healthFilter(query.show);
  const requestedPage = healthPage(query.page);
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const { role, connections, reconnect, holds } = await inWorkspace(ctx, async (tx, role) => ({
    role,
    connections: await listWorkspaceConnections(tx),
    // Weekly checks of a stream's records held for a person (ADR 0041).
    holds: await heldLiveIdPasses(tx, appNow()),
    reconnect: new Set(
      // Only owners and admins can reconnect, so only they are told to.
      canManageConnections(role) && shopifyReconnectOpen(appNow())
        ? await shopifyConnectionsToReconnect(tx, getVault())
        : [],
    ),
  }));
  const editable = canManageConnections(role);
  const base = workspacePath(ctx.workspace.slug);
  const counts: Record<HealthFilter, number> = {
    all: connections.length,
    failing: connections.filter((c) => inHealthFilter(c, "failing")).length,
    login: connections.filter((c) => inHealthFilter(c, "login")).length,
  };
  const shown = connections.filter((c) => inHealthFilter(c, show));
  const slice = pageSlice(shown, requestedPage);

  return (
    <>
      <PageHeader eyebrow={ctx.workspace.name} title="Health" />
      <p className="max-w-[65ch] text-sm text-text-2">
        Every connection across this workspace&apos;s brands: how it&apos;s syncing, and what it
        needs. Times are in each brand&apos;s time zone.
      </p>
      {connections.length === 0 ? (
        <EmptyState
          title="No connections yet"
          action={
            <Link href={base} className="text-sm text-action underline underline-offset-2">
              Go to brands
            </Link>
          }
        >
          Add a connection from a brand&apos;s Connections page, and its health shows here.
        </EmptyState>
      ) : (
        <>
          <nav aria-label="Show connections" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <ul className="flex w-max gap-1 rounded-lg bg-sunken p-1">
              {(Object.keys(HEALTH_FILTERS) as HealthFilter[]).map((key) => {
                const active = key === show;
                return (
                  <li key={key}>
                    <Link
                      href={key === "all" ? `${base}/health` : `${base}/health?show=${key}`}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-9 items-center gap-2 rounded-md px-3 text-sm whitespace-nowrap",
                        active
                          ? "bg-surface font-semibold text-text shadow-sm"
                          : "text-text-2 hover:text-text",
                      )}
                    >
                      {HEALTH_FILTERS[key]}
                      <span className="tabular text-xs text-muted">{counts[key]}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          {shown.length === 0 && show !== "all" ? (
            <EmptyState title={EMPTY[show].title}>{EMPTY[show].body}</EmptyState>
          ) : (
            <>
              <HealthTable
                connections={slice.items}
                slug={ctx.workspace.slug}
                editable={editable}
                locale={locale}
                reconnect={reconnect}
                holds={holds}
              />
              <HealthPager
                slug={ctx.workspace.slug}
                show={show}
                page={slice.page}
                pages={slice.pages}
                start={slice.start}
                count={shown.length}
              />
            </>
          )}
        </>
      )}
    </>
  );
}

/** The table's columns, so a row's actions span them all. */
const HEALTH_COLUMNS = 6;

function HealthTable({
  connections,
  slug,
  editable,
  locale,
  reconnect,
  holds,
}: {
  connections: readonly WorkspaceConnection[];
  slug: string;
  editable: boolean;
  locale: string | undefined;
  reconnect: ReadonlySet<string>;
  holds: readonly HeldLiveIdPass[];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[20rem] text-left text-[13px] sm:text-sm">
        <caption className="sr-only">Connections</caption>
        <thead className="border-b border-sunken text-xs text-muted">
          <tr>
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              Connection
            </th>
            <th scope="col" className="hidden px-2 py-2 font-medium sm:px-3 sm:table-cell">
              Brand
            </th>
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              State
            </th>
            <th scope="col" className="hidden px-2 py-2 font-medium sm:px-3 lg:table-cell">
              Last synced
            </th>
            <th scope="col" className="hidden px-2 py-2 font-medium sm:px-3 lg:table-cell">
              Complete through
            </th>
            <th scope="col" className="px-2 py-2 font-medium sm:px-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {connections.map((c) => (
            <HealthRow
              key={c.id}
              c={c}
              slug={slug}
              editable={editable}
              locale={locale}
              reconnect={reconnect.has(c.id)}
              holds={holds.filter((h) => h.connectionId === c.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HealthRow({
  c,
  slug,
  editable,
  locale,
  reconnect,
  holds,
}: {
  c: WorkspaceConnection;
  slug: string;
  editable: boolean;
  locale: string | undefined;
  reconnect: boolean;
  holds: readonly HeldLiveIdPass[];
}) {
  const state = connectionState(c);
  const note = loginNote(c);
  const error = lastError(c);
  const synced = lastSynced(c);
  const complete = completeThrough(c);
  const syncedLabel = synced
    ? formatInstant(synced, c.brandTimeZone, locale, { zone: true })
    : "Not yet";
  const completeLabel = complete ? formatDays(complete, complete, locale) : "Not yet";
  const id = `health-${c.id}`;
  const brandPage = workspacePath(slug, `/b/${c.brandId}`);
  const target = { slug, brandId: c.brandId, connectionId: c.id };
  return (
    <HealthRowShell
      id={id}
      name={c.name}
      columns={HEALTH_COLUMNS}
      cells={
        <>
          {/* The row's header names the connection only: a screen reader repeats it per cell. */}
          <th scope="row" className="px-2 py-3 sm:px-3 font-normal">
            <div className="flex min-w-0 items-start gap-2">
              <PlatformTile provider={c.provider} name={providerName(c.provider)} size={28} />
              <div className="min-w-0">
                <div className="font-semibold break-words">{c.name}</div>
                <div className="text-xs break-words text-muted">
                  {providerName(c.provider)}
                  <span className="sm:hidden">
                    {" "}
                    ·{" "}
                    <Link
                      href={brandPage}
                      className="text-text-2 underline-offset-2 hover:underline"
                    >
                      {c.brandName}
                    </Link>
                  </span>
                </div>
              </div>
            </div>
          </th>
          <td className="hidden px-2 py-3 sm:px-3 sm:table-cell">
            <Link href={brandPage} className="text-text-2 underline-offset-2 hover:underline">
              {c.brandName}
            </Link>
          </td>
          <td className="px-2 py-3 sm:px-3">
            <Badge tone={state.tone}>{state.label}</Badge>
            <p className="mt-1 text-xs text-text-2 lg:hidden">
              Last synced {syncedLabel}. Complete through {completeLabel}.
            </p>
            {error ? (
              <div className="mt-2">
                <SyncErrorNote
                  error={error}
                  provider={c.provider}
                  timeZone={c.brandTimeZone}
                  locale={locale}
                  zone
                />
              </div>
            ) : null}
            {note ? <p className="mt-2 text-xs text-text-2">{note}</p> : null}
            {holds.map((h) => (
              <LiveIdHold
                key={h.listingId}
                {...target}
                listingId={h.listingId}
                name={c.name}
                stream={h.stream}
                platform={providerName(c.provider)}
                reason={h.reason}
                released={h.releasedAt !== null}
                stale={h.stale}
                editable={editable}
              />
            ))}
            {reconnect ? (
              <ShopifyReconnect
                href={shopifyReconnectHref(
                  workspacePath(slug, `/b/${c.brandId}`),
                  c.externalAccountId,
                )}
                name={c.name}
                className="mt-2 text-xs text-text-2"
              />
            ) : null}
          </td>
          <td className="hidden px-2 py-3 sm:px-3 whitespace-nowrap lg:table-cell">
            {syncedLabel}
          </td>
          <td className="hidden px-2 py-3 sm:px-3 whitespace-nowrap lg:table-cell">
            {completeLabel}
          </td>
        </>
      }
    >
      <ConnectionSwitch
        id={`${id}-enabled`}
        label="Load new data"
        help="Off pauses syncing. The data already loaded stays."
        on={c.enabled}
        editable={editable}
        target={{ ...target, field: "enabled" }}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {editable && !syncBlocked(c, WORKER_PROVIDERS) ? (
          <>
            {/* The actions can close before the answer comes, so a toast says it. */}
            <SyncNow {...target} name={c.name} announce="toast" />
            <BackfillButton {...target} name={c.name} today={todayIn(c.brandTimeZone, appNow())} />
          </>
        ) : null}
        <Link
          href={`${brandPage}/connections#connection-${c.id}`}
          aria-label={`Open connection: ${c.name}`}
          className="text-sm text-action underline underline-offset-2"
        >
          Open connection
        </Link>
      </div>
    </HealthRowShell>
  );
}

function HealthPager({
  slug,
  show,
  page,
  pages,
  start,
  count,
}: {
  slug: string;
  show: HealthFilter;
  page: number;
  pages: number;
  start: number;
  count: number;
}) {
  if (pages < 2) return null;
  const href = (n: number) => healthHref(workspacePath(slug, "/health"), show, n);
  const from = start + 1;
  const to = Math.min(start + HEALTH_PAGE_SIZE, count);
  return (
    <nav aria-label="Connection pages" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="text-sm text-text-2">
        {from}–{to} of {count}
      </p>
      <div className="flex gap-3">
        {page > 1 ? (
          <Link href={href(page - 1)} className="text-sm text-action underline underline-offset-2">
            Previous
          </Link>
        ) : (
          <span className="text-sm text-muted">Previous</span>
        )}
        {page < pages ? (
          <Link href={href(page + 1)} className="text-sm text-action underline underline-offset-2">
            Next
          </Link>
        ) : (
          <span className="text-sm text-muted">Next</span>
        )}
      </div>
    </nav>
  );
}
