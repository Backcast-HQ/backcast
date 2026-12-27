// A brand's connections as the app shows them: the account, its switches, how many logins reach
// it and how each stream is syncing. Run inside withMember (or withWorkspace); RLS keeps every
// query to the workspace, and each one is also filtered by the brand.
import { and, asc, count, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  connectionLogins,
  connections,
  loginCredentials,
  logins,
  syncState,
  type SyncError,
} from "./schema/connections.ts";
import { brands } from "./schema/tenancy.ts";
import { effortLinks, efforts } from "./schema/goals.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

export interface StreamHealth {
  stream: string;
  status: (typeof syncState.$inferSelect)["status"];
  /** ISO instant of the last clean sync, or null before the first. */
  lastSuccessAt: string | null;
  /** The newest reporting day clean syncs have made complete, or null. */
  completeThrough: string | null;
  consecutiveFailures: number;
  /** Why the last run failed, as a fixed code, and when (ISO); null after a clean run. */
  lastError: SyncError | null;
  lastErrorAt: string | null;
}

export interface BrandConnection {
  id: string;
  provider: string;
  /** The account's name as the platform gave it: data, never markup or instructions. */
  name: string;
  externalAccountId: string;
  accountTimeZone: string | null;
  accountCurrency: string | null;
  /** Whether data keeps loading (ADR 0004). */
  enabled: boolean;
  /** Whether its data answers queries (ADR 0004). */
  inReports: boolean;
  /**
   * Logins linked to it, how many of those still work, and how many of those the worker would use
   * now: not backing off after a failure on this account (ADR 0010).
   */
  logins: { linked: number; ok: number; ready: number };
  /**
   * When the soonest of its working logins' credentials stop working, where they say (a pasted
   * token made to expire, ADR 0048; for a connector that refreshes, its access token's own
   * expiry, which the app doesn't show). Null when none says.
   */
  credentialsExpireAt?: string | null;
  streams: StreamHealth[];
}

const connectionColumns = {
  id: connections.id,
  provider: connections.provider,
  name: connections.name,
  externalAccountId: connections.externalAccountId,
  accountTimeZone: connections.accountTimeZone,
  accountCurrency: connections.accountCurrency,
  enabled: connections.enabled,
  inReports: connections.inReports,
};

/** The brand's connections, by provider and name, with their logins and streams. Removed ones are left out. */
export async function listBrandConnections(
  tx: ScopedTx,
  brandId: string,
): Promise<BrandConnection[]> {
  const rows = await tx
    .select(connectionColumns)
    .from(connections)
    .where(and(eq(connections.brandId, brandId), isNull(connections.removedAt)))
    .orderBy(asc(connections.provider), asc(connections.name), asc(connections.id));
  return withHealth(tx, rows);
}

export interface WorkspaceConnection extends BrandConnection {
  brandId: string;
  brandName: string;
  /** The brand's reporting time zone, which its times are shown in. */
  brandTimeZone: string;
}

/**
 * Every connection in the workspace, across its brands, by brand name, provider and name, with
 * their logins and streams: the Health page's list. RLS keeps it to the transaction's workspace.
 */
export async function listWorkspaceConnections(tx: ScopedTx): Promise<WorkspaceConnection[]> {
  const rows = await tx
    .select({
      ...connectionColumns,
      brandId: brands.id,
      brandName: brands.name,
      brandTimeZone: brands.reportingTimeZone,
    })
    .from(connections)
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, connections.workspaceId), eq(brands.id, connections.brandId)),
    )
    // An archived brand is gone from every page, its connections with it; so is a removed
    // connection, while its purge runs.
    .where(and(isNull(brands.archivedAt), isNull(connections.removedAt)))
    .orderBy(
      asc(brands.name),
      asc(brands.id),
      asc(connections.provider),
      asc(connections.name),
      asc(connections.id),
    );
  return withHealth(tx, rows);
}

/** Adds each connection's logins and streams. */
async function withHealth<R extends { id: string }>(
  tx: ScopedTx,
  rows: R[],
): Promise<(R & Pick<BrandConnection, "logins" | "streams" | "credentialsExpireAt">)[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const streams = await tx
    .select({
      connectionId: syncState.connectionId,
      stream: syncState.stream,
      status: syncState.status,
      lastSuccessAt: syncState.lastSuccessAt,
      completeThrough: syncState.completeThrough,
      consecutiveFailures: syncState.consecutiveFailures,
      lastError: syncState.lastError,
      lastErrorAt: syncState.lastErrorAt,
    })
    .from(syncState)
    .where(inArray(syncState.connectionId, ids))
    .orderBy(asc(syncState.stream));

  const linked = await tx
    .select({
      connectionId: connectionLogins.connectionId,
      linked: count(),
      ok: sql<number>`count(*) filter (where ${logins.status} = 'ok')`.mapWith(Number),
      ready: sql<number>`count(*) filter (where ${logins.status} = 'ok'
        and (${connectionLogins.notBefore} is null or ${connectionLogins.notBefore} <= now()))`.mapWith(
        Number,
      ),
    })
    .from(connectionLogins)
    .innerJoin(
      logins,
      and(
        eq(logins.workspaceId, connectionLogins.workspaceId),
        eq(logins.id, connectionLogins.loginId),
      ),
    )
    .where(inArray(connectionLogins.connectionId, ids))
    .groupBy(connectionLogins.connectionId);

  // The soonest expiry among the working logins' credentials: only when it is, never the secret.
  const expiring = await tx
    .select({
      connectionId: connectionLogins.connectionId,
      expiresAt: sql<Date | null>`min(${loginCredentials.expiresAt})`.mapWith(
        (v: string | Date | null) => (v === null ? null : new Date(v)),
      ),
    })
    .from(connectionLogins)
    .innerJoin(
      logins,
      and(
        eq(logins.workspaceId, connectionLogins.workspaceId),
        eq(logins.id, connectionLogins.loginId),
      ),
    )
    .innerJoin(
      loginCredentials,
      and(
        eq(loginCredentials.workspaceId, connectionLogins.workspaceId),
        eq(loginCredentials.loginId, connectionLogins.loginId),
      ),
    )
    .where(and(inArray(connectionLogins.connectionId, ids), eq(logins.status, "ok")))
    .groupBy(connectionLogins.connectionId);

  return rows.map((r) => {
    const l = linked.find((x) => x.connectionId === r.id);
    const expiresAt = expiring.find((x) => x.connectionId === r.id)?.expiresAt ?? null;
    return {
      ...r,
      logins: { linked: l?.linked ?? 0, ok: l?.ok ?? 0, ready: l?.ready ?? 0 },
      credentialsExpireAt: expiresAt?.toISOString() ?? null,
      streams: streams
        .filter((s) => s.connectionId === r.id)
        .map(({ connectionId: _, ...s }) => ({
          ...s,
          lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
          lastErrorAt: s.lastErrorAt?.toISOString() ?? null,
        })),
    };
  });
}

export interface ConnectionSwitches {
  enabled?: boolean;
  inReports?: boolean;
}

/**
 * Turns a brand's connection's loading (`enabled`) or reporting (`inReports`) on or off. Returns
 * whether the connection was found; a removed one isn't. The caller checks the person may change it.
 */
export async function setConnectionSwitches(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  switches: ConnectionSwitches,
): Promise<boolean> {
  const rows = await tx
    .update(connections)
    .set({ ...switches, updatedAt: new Date() })
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.id, connectionId),
        isNull(connections.removedAt),
      ),
    )
    .returning({ id: connections.id, label: connections.name });
  const targets = rows.map((r) => ({ type: "connection", ...r }));
  const { enabled, inReports } = switches;
  if (enabled !== undefined) {
    await recordAudit(tx, "connection.changed", targets, enabled ? "loading_on" : "loading_off");
  }
  if (inReports !== undefined) {
    await recordAudit(tx, "connection.changed", targets, inReports ? "reports_on" : "reports_off");
  }
  return rows.length > 0;
}

/** One of the brand's connections with its config, for a page that changes a setting in it. */
export interface ConnectionSettings {
  id: string;
  provider: string;
  name: string;
  externalAccountId: string;
  config: Record<string, unknown>;
  /** The account's IANA time zone, as recorded on the connection. */
  accountTimeZone: string | null;
  /** Linked logins that still work, in the order a sync tries them. */
  loginIds: string[];
}

/** The brand's connection, with its config and working logins; null when missing or removed. */
export async function getConnectionSettings(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
): Promise<ConnectionSettings | null> {
  const [row] = await tx
    .select({
      id: connections.id,
      provider: connections.provider,
      name: connections.name,
      externalAccountId: connections.externalAccountId,
      config: connections.config,
      accountTimeZone: connections.accountTimeZone,
    })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.id, connectionId),
        isNull(connections.removedAt),
      ),
    );
  if (!row) return null;
  const linked = await tx
    .select({ loginId: connectionLogins.loginId })
    .from(connectionLogins)
    .innerJoin(
      logins,
      and(
        eq(logins.workspaceId, connectionLogins.workspaceId),
        eq(logins.id, connectionLogins.loginId),
      ),
    )
    .where(and(eq(connectionLogins.connectionId, connectionId), eq(logins.status, "ok")))
    .orderBy(asc(connectionLogins.priority));
  return { ...row, loginIds: linked.map((l) => l.loginId) };
}

/**
 * The streams a config change resets, from the connector (`streamsToReset` in the connector SDK):
 * only those reading a changed key (ADR 0044). Without it, every stream is reset.
 */
export type ResetStreams = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) => readonly string[];

/**
 * Starts the streams a config change touched over: their next run reads their history again, as
 * if new, since rows synced under the old setting don't match the new one. Every stream when the
 * caller doesn't say which.
 */
async function resetSyncState(
  tx: ScopedTx,
  connectionId: string,
  streams: readonly string[] | null,
): Promise<void> {
  if (streams !== null && streams.length === 0) return;
  await tx
    .update(syncState)
    .set({ cursor: null, backfilledFrom: null, lastFullAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(syncState.connectionId, connectionId),
        ...(streams === null ? [] : [inArray(syncState.stream, [...streams])]),
      ),
    );
}

/**
 * Changes some of a brand's connection's config, merged over what it holds. When anything changed,
 * the next run reads the history of each stream the change touched again (`resetStreams`; every
 * stream when it isn't given), as if new. Returns whether the connection was found; a removed one
 * isn't. The caller checks the person may change it, and that the result suits the connector.
 */
export async function setConnectionConfig(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  changes: Record<string, unknown>,
  opts: { resetStreams?: ResetStreams } = {},
): Promise<boolean> {
  const [before] = await tx
    .select({ config: connections.config, name: connections.name })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.id, connectionId),
        isNull(connections.removedAt),
      ),
    )
    .for("update");
  if (!before) return false;
  const config = { ...before.config, ...changes };
  if (JSON.stringify(config) === JSON.stringify(before.config)) return true;
  await tx
    .update(connections)
    .set({ config, updatedAt: new Date() })
    .where(eq(connections.id, connectionId));
  await resetSyncState(tx, connectionId, opts.resetStreams?.(before.config, config) ?? null);
  const target = { type: "connection", id: connectionId, label: before.name };
  await recordAudit(tx, "connection.changed", target, "settings");
  return true;
}

export interface NewConnection {
  brandId: string;
  provider: string;
  /** The platform's id for the account, as the connector lists it. */
  externalAccountId: string;
  name: string;
  /** The connector's config, already checked against its configSchema. */
  config: Record<string, unknown>;
  accountTimeZone: string | null;
  accountCurrency: string | null;
  /**
   * When the config of a connection that already exists changes, sync its history again from the
   * start: for a source whose config says how to read it (a sheet's column mapping), rows synced
   * under the old config don't match the new one.
   */
  resyncOnConfigChange?: boolean;
  /**
   * Config keys an existing connection keeps when `config` doesn't set them: settings a person
   * chose on it, such as a Klaviyo conversion metric. Everything else in `config` is replaced.
   */
  keepConfig?: readonly string[];
  /** With `resyncOnConfigChange`: the streams a change resets. Every stream when not given. */
  resetStreams?: ResetStreams;
}

/**
 * The brand had this account connected, and that connection was removed: its data is still being
 * deleted, so the account can't be connected again until that's done.
 */
export class ConnectionRemovingError extends Error {
  override readonly name = "ConnectionRemovingError";
  constructor() {
    super("this account's removed connection is still being deleted");
  }
}

/**
 * Adds a brand's connection to a platform account, or refreshes the one it already has (same
 * provider and account): its name, config, zone and currency. Its switches and history stay.
 * Returns the connection's id. Throws ConnectionRemovingError while the brand's removed connection
 * to the account is still being purged. The caller checks the person may add it.
 */
export async function saveConnection(
  tx: ScopedTx,
  workspaceId: string,
  c: NewConnection,
): Promise<string> {
  const fields = {
    name: c.name,
    config: c.config,
    accountTimeZone: c.accountTimeZone,
    accountCurrency: c.accountCurrency,
  };
  const [before] = c.resyncOnConfigChange
    ? await tx
        .select({ id: connections.id, config: connections.config })
        .from(connections)
        .where(
          and(
            eq(connections.brandId, c.brandId),
            eq(connections.provider, c.provider),
            eq(connections.externalAccountId, c.externalAccountId),
          ),
        )
        .for("update")
    : [];
  const [row] = await tx
    .insert(connections)
    .values({
      workspaceId,
      id: randomUUID(),
      brandId: c.brandId,
      provider: c.provider,
      externalAccountId: c.externalAccountId,
      ...fields,
    })
    .onConflictDoUpdate({
      target: [
        connections.workspaceId,
        connections.brandId,
        connections.provider,
        connections.externalAccountId,
      ],
      // The config is replaced, except for the keys named to keep: settings a person chose on the
      // connection (a Klaviyo conversion metric) that connecting the account again doesn't set.
      set: {
        ...fields,
        config:
          c.keepConfig && c.keepConfig.length > 0
            ? sql`coalesce((select jsonb_object_agg(k.key, k.value) from jsonb_each(${connections.config}) k where k.key in (${sql.join(
                c.keepConfig.map((key) => sql`${key}`),
                sql`, `,
              )})), '{}'::jsonb) || ${JSON.stringify(c.config)}::jsonb`
            : fields.config,
        updatedAt: new Date(),
      },
      // A removed connection is never brought back: its purge would go on deleting its data.
      setWhere: isNull(connections.removedAt),
    })
    // xmax is 0 only on a row this statement inserted.
    .returning({ id: connections.id, isNew: sql<boolean>`xmax = 0` });
  if (!row) throw new ConnectionRemovingError();
  const target = { type: "connection", id: row.id, label: c.name };
  if (row.isNew) await recordAudit(tx, "connection.added", target);
  else await recordAudit(tx, "connection.reconnected", target, "account");
  if (before) {
    // What the connection now holds: the new config over the keys it kept.
    const kept = Object.fromEntries(
      Object.entries(before.config).filter(([k]) => c.keepConfig?.includes(k)),
    );
    const after = { ...kept, ...c.config };
    if (JSON.stringify(sortedKeys(after)) !== JSON.stringify(sortedKeys(before.config))) {
      // The next run backfills each stream the change touched again, as if new; the window it
      // replaces in raw covers what the old config read.
      await resetSyncState(tx, row.id, c.resetStreams?.(before.config, after) ?? null);
    }
  }
  return row.id;
}

/** A config with its keys sorted at every depth, as jsonb compares it. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortedKeys((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

export interface RemovedConnection {
  /**
   * The ids of the efforts its campaigns belonged to. They're locked until the transaction ends,
   * so `settleRemovedEfforts` in @backcast/goals can tidy them in the same transaction with nothing
   * moving under it.
   */
  efforts: string[];
  /** Logins that served only this connection, deleted with their credentials when asked. */
  logins: number;
}

/** Ids in batches small enough for one statement's bind parameters. */
export function batches<T>(items: readonly T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Locks the efforts a connection's campaigns belong to, in id order as mergeEfforts locks them,
 * and returns their ids. The caller holds the connection's row lock already. A merge that commits
 * while this waits can move a campaign to an effort not yet locked, so it reads again until the
 * set holds still. Locks taken on a later round can be out of order with the first; a deadlock that
 * causes is aborted by Postgres and tried again by the caller.
 */
export async function lockConnectionEfforts(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
): Promise<string[]> {
  const locked = new Set<string>();
  for (;;) {
    const linked = await tx
      .selectDistinct({ effortId: effortLinks.effortId })
      .from(effortLinks)
      .where(and(eq(effortLinks.brandId, brandId), eq(effortLinks.connectionId, connectionId)));
    const fresh = linked
      .map((l) => l.effortId)
      .filter((id) => !locked.has(id))
      .sort();
    if (fresh.length === 0) break;
    // In batches, so an account with tens of thousands of efforts stays under Postgres's limit on
    // bind parameters; the batches go in id order too.
    for (const batch of batches(fresh)) {
      await tx
        .select({ id: efforts.id })
        .from(efforts)
        .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, batch)))
        .orderBy(asc(efforts.id))
        .for("update");
    }
    for (const id of fresh) locked.add(id);
  }
  // Every effort locked, including any a merge emptied meanwhile: settling one that no longer
  // holds a campaign from this account changes nothing it shouldn't.
  return [...locked].sort();
}

/**
 * Removes a brand's connection, at once as far as anyone can see: it's marked removed, which turns
 * off its loading and reporting for good and hides it from every page, and its campaigns leave
 * their efforts. Its login links go, and with `removeLogins`, logins that reach no other connection
 * go too, with their sealed credentials; otherwise every login stays for the workspace (ADR 0010).
 * The data it synced stays until the `connection.purge` job deletes it in batches, then the
 * connection (`finishConnectionPurge`); the caller queues that job once this commits. The efforts
 * it fed are returned for the caller to settle. Returns null when the brand has no such connection,
 * or it's removed already. The caller checks the person may remove it.
 */
export async function removeConnection(
  tx: ScopedTx,
  brandId: string,
  connectionId: string,
  opts: { removeLogins: boolean },
): Promise<RemovedConnection | null> {
  // The logins it may delete are locked before the connection, the order connecting an account
  // takes them in (holdLogin, then the connection), so the two queue instead of deadlocking.
  // No other connection can be linked to one of them while this decides to delete it. A login
  // linked after this read is left alone.
  let loginIds: string[] = [];
  if (opts.removeLogins) {
    const used = await tx
      .select({ loginId: connectionLogins.loginId })
      .from(connectionLogins)
      .where(eq(connectionLogins.connectionId, connectionId));
    loginIds = used.map((u) => u.loginId).sort();
    if (loginIds.length > 0) {
      await tx
        .select({ id: logins.id })
        .from(logins)
        .where(inArray(logins.id, loginIds))
        .orderBy(asc(logins.id))
        .for("update");
    }
  }
  // Then the connection: a discovery (which locks this row first and skips a removed connection),
  // or a login being linked to it (whose foreign key checks need a share lock on this row), waits
  // until this commits, or this waits for it; either way nothing it adds is missed below. Any link
  // that still turns up later is settled when the purge deletes the connection.
  const found = await tx
    .select({ id: connections.id, label: connections.name })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        eq(connections.id, connectionId),
        isNull(connections.removedAt),
      ),
    )
    .for("update");
  if (found.length === 0) return null;
  const locked = await lockConnectionEfforts(tx, brandId, connectionId);
  // Its campaigns leave their efforts now, so the efforts can be settled now; its data waits.
  await tx
    .delete(effortLinks)
    .where(and(eq(effortLinks.brandId, brandId), eq(effortLinks.connectionId, connectionId)));
  await tx
    .update(connections)
    .set({ removedAt: new Date(), enabled: false, inReports: false, updatedAt: new Date() })
    .where(and(eq(connections.brandId, brandId), eq(connections.id, connectionId)));
  const removed = found.map((c) => ({ type: "connection", ...c }));
  await recordAudit(tx, "connection.removed", removed, "removed");
  // No login serves it any more, so none counts as used by it below, and it's never due a sync.
  await tx.delete(connectionLogins).where(eq(connectionLogins.connectionId, connectionId));
  let removedLogins = 0;
  if (opts.removeLogins && loginIds.length > 0) {
    const gone = await tx
      .delete(logins)
      .where(
        and(
          inArray(logins.id, loginIds),
          // A login signed in again within the hour may be waiting in the account picker to
          // connect another account (saved first, linked after): it stays.
          lt(logins.updatedAt, sql`now() - interval '1 hour'`),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(connectionLogins)
              .where(
                and(
                  eq(connectionLogins.workspaceId, logins.workspaceId),
                  eq(connectionLogins.loginId, logins.id),
                ),
              ),
          ),
        ),
      )
      .returning({ id: logins.id, label: logins.label });
    removedLogins = gone.length;
    const targets = gone.map((l) => ({ type: "login", ...l }));
    await recordAudit(tx, "login.removed", targets, "with_connection");
  }
  return { efforts: locked, logins: removedLogins };
}
