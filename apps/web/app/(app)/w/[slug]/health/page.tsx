import { listWorkspaceConnections, type WorkspaceConnection } from "@backcast/db";
import { Badge, Card, cn } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { PageHeader } from "../../../../../components/app-shell.tsx";
import { ConnectionSwitch } from "../../../../../components/connection-switch.tsx";
import { EmptyState } from "../../../../../components/empty-state.tsx";
import { InitialsTile } from "../../../../../components/list.tsx";
import { SyncErrorNote } from "../../../../../components/sync-error.tsx";
import { BackfillButton } from "../../../../../components/backfill-button.tsx";
import { SyncNow } from "../../../../../components/sync-now.tsx";
import {
  canManageConnections,
  completeThrough,
  connectionState,
  formatInstant,
  HEALTH_FILTERS,
  healthFilter,
  inHealthFilter,
  lastError,
  lastSynced,
  providerName,
  syncBlocked,
  type HealthFilter,
} from "../../../../../lib/connections.ts";
import { WORKER_PROVIDERS } from "../../../../../lib/connectors.ts";
import { pickLocale } from "../../../../../lib/locale.ts";
import { formatDays, todayIn } from "../../../../../lib/overview.ts";
import { appNow } from "../../../../../lib/clock.ts";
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
 * Every connection in the workspace, across its brands: its state, when it last synced, the day
 * it's complete through and why it last failed. Filtered to the failing ones or those needing a
 * login by `?show=`. Owners and admins can sync now and pause or resume loading; everyone can open
 * the connection on its brand's page. Account and brand names are rendered as text only.
 */
export default async function HealthPage({ params, searchParams }: PageProps<"/w/[slug]/health">) {
  const { slug } = await params;
  const show = healthFilter((await searchParams).show);
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const { role, connections } = await inWorkspace(ctx, async (tx, role) => ({
    role,
    connections: await listWorkspaceConnections(tx),
  }));
  const editable = canManageConnections(role);
  const base = workspacePath(ctx.workspace.slug);
  const counts: Record<HealthFilter, number> = {
    all: connections.length,
    failing: connections.filter((c) => inHealthFilter(c, "failing")).length,
    login: connections.filter((c) => inHealthFilter(c, "login")).length,
  };
  const shown = connections.filter((c) => inHealthFilter(c, show));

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
            <ul aria-label="Connections" className="grid gap-3 lg:grid-cols-2">
              {shown.map((c) => (
                <li key={c.id}>
                  <HealthCard c={c} slug={ctx.workspace.slug} editable={editable} locale={locale} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function HealthCard({
  c,
  slug,
  editable,
  locale,
}: {
  c: WorkspaceConnection;
  slug: string;
  editable: boolean;
  locale: string | undefined;
}) {
  const state = connectionState(c);
  const error = lastError(c);
  const synced = lastSynced(c);
  const complete = completeThrough(c);
  const id = `health-${c.id}`;
  const brandPage = workspacePath(slug, `/b/${c.brandId}`);
  const target = { slug, brandId: c.brandId, connectionId: c.id };
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex items-start gap-3">
        <InitialsTile name={providerName(c.provider)} size={32} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-base font-semibold break-words">{c.name}</h2>
          <p className="text-xs break-words text-muted">
            {providerName(c.provider)} ·{" "}
            <Link href={brandPage} className="text-text-2 underline-offset-2 hover:underline">
              {c.brandName}
            </Link>
          </p>
        </div>
        <Badge tone={state.tone}>{state.label}</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted">Last synced</dt>
          <dd className="text-sm">
            {synced ? formatInstant(synced, c.brandTimeZone, locale, { zone: true }) : "Not yet"}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted">Complete through</dt>
          <dd className="text-sm">
            {complete ? formatDays(complete, complete, locale) : "Not yet"}
          </dd>
        </div>
      </dl>
      {error ? (
        <SyncErrorNote error={error} timeZone={c.brandTimeZone} locale={locale} zone />
      ) : null}
      {c.logins.ok === 0 ? (
        <p className="text-sm text-text-2">
          {c.logins.linked === 0
            ? "No login reaches this account, so it can't sync."
            : "Every login for this account needs signing in again, so it can't sync."}
        </p>
      ) : null}
      <div className="mt-auto flex flex-col gap-3 border-t border-sunken pt-3">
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
              <SyncNow {...target} name={c.name} />
              <BackfillButton
                {...target}
                name={c.name}
                today={todayIn(c.brandTimeZone, appNow())}
              />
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
      </div>
    </Card>
  );
}
