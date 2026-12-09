// A client's connections as the app shows them: the account, its switches, how many logins reach
// it and how each stream is syncing. Run inside withMember (or withWorkspace); RLS keeps every
// query to the workspace, and each one is also filtered by the client.
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { connectionLogins, connections, logins, syncState } from "./schema/connections.ts";
import type { ScopedTx } from "./tenant.ts";

export interface StreamHealth {
  stream: string;
  status: (typeof syncState.$inferSelect)["status"];
  /** ISO instant of the last clean sync, or null before the first. */
  lastSuccessAt: string | null;
  /** The newest reporting day clean syncs have made complete, or null. */
  completeThrough: string | null;
  consecutiveFailures: number;
}

export interface ClientConnection {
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
  streams: StreamHealth[];
}

/** The client's connections, by provider and name, with their logins and streams. */
export async function listClientConnections(
  tx: ScopedTx,
  clientId: string,
): Promise<ClientConnection[]> {
  const rows = await tx
    .select({
      id: connections.id,
      provider: connections.provider,
      name: connections.name,
      externalAccountId: connections.externalAccountId,
      accountTimeZone: connections.accountTimeZone,
      accountCurrency: connections.accountCurrency,
      enabled: connections.enabled,
      inReports: connections.inReports,
    })
    .from(connections)
    .where(eq(connections.clientId, clientId))
    .orderBy(asc(connections.provider), asc(connections.name), asc(connections.id));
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

  return rows.map((r) => {
    const l = linked.find((x) => x.connectionId === r.id);
    return {
      ...r,
      logins: { linked: l?.linked ?? 0, ok: l?.ok ?? 0, ready: l?.ready ?? 0 },
      streams: streams
        .filter((s) => s.connectionId === r.id)
        .map(({ connectionId: _, ...s }) => ({
          ...s,
          lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
        })),
    };
  });
}

export interface ConnectionSwitches {
  enabled?: boolean;
  inReports?: boolean;
}

/**
 * Turns a client's connection's loading (`enabled`) or reporting (`inReports`) on or off. Returns
 * whether the connection was found. The caller checks the person may change it.
 */
export async function setConnectionSwitches(
  tx: ScopedTx,
  clientId: string,
  connectionId: string,
  switches: ConnectionSwitches,
): Promise<boolean> {
  const rows = await tx
    .update(connections)
    .set({ ...switches, updatedAt: new Date() })
    .where(and(eq(connections.clientId, clientId), eq(connections.id, connectionId)))
    .returning({ id: connections.id });
  return rows.length > 0;
}

export interface NewConnection {
  clientId: string;
  provider: string;
  /** The platform's id for the account, as the connector lists it. */
  externalAccountId: string;
  name: string;
  /** The connector's config, already checked against its configSchema. */
  config: Record<string, unknown>;
  accountTimeZone: string | null;
  accountCurrency: string | null;
}

/**
 * Adds a client's connection to a platform account, or refreshes the one it already has (same
 * provider and account): its name, config, zone and currency. Its switches and history stay.
 * Returns the connection's id. The caller checks the person may add it.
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
  const [row] = await tx
    .insert(connections)
    .values({
      workspaceId,
      id: randomUUID(),
      clientId: c.clientId,
      provider: c.provider,
      externalAccountId: c.externalAccountId,
      ...fields,
    })
    .onConflictDoUpdate({
      target: [
        connections.workspaceId,
        connections.clientId,
        connections.provider,
        connections.externalAccountId,
      ],
      set: { ...fields, updatedAt: new Date() },
    })
    .returning({ id: connections.id });
  if (!row) throw new Error("saveConnection: the connection wasn't written");
  return row.id;
}
