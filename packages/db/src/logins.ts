// Logins and their links to connections (ADR 0010), through the RLS-scoped transaction. Run each
// inside withWorkspace. The worker reads a connection's logins in priority order and records how
// each login and link fared; adding and linking logins is what the UI will call.
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { connectionLogins, connections, logins } from "./schema/connections.ts";
import { brands } from "./schema/tenancy.ts";
import {
  lockLoginCredentials,
  putCredentials,
  type StoredLoginCredentials,
} from "./secrets/credentials.ts";
import type { Vault } from "./secrets/vault.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

export interface NewLogin {
  provider: string;
  label: string;
  /** From the connector's identityKey, or a keyed fingerprint where the credentials name no one. */
  identityKey: string;
  stored: StoredLoginCredentials;
  /**
   * The scopes the sign-in granted, as the platform listed them; null or absent where it didn't
   * say (a paste). Replaces what an earlier sign-in recorded, as the credentials do.
   */
  grantedScopes?: readonly string[] | null;
}

/**
 * Adds a login, or updates the one with the same identity: its label, credentials and status, so
 * reconnecting a dead login revives it for every connection it serves. Returns the login's id.
 */
export async function saveLogin(
  tx: ScopedTx,
  vault: Vault,
  workspaceId: string,
  login: NewLogin,
): Promise<string> {
  const scopes = login.grantedScopes ? [...new Set(login.grantedScopes)].sort() : null;
  const [row] = await tx
    .insert(logins)
    .values({
      workspaceId,
      id: randomUUID(),
      provider: login.provider,
      label: login.label,
      identityKey: login.identityKey,
      grantedScopes: scopes,
    })
    .onConflictDoUpdate({
      target: [logins.workspaceId, logins.provider, logins.identityKey],
      set: { label: login.label, status: "ok", grantedScopes: scopes, updatedAt: new Date() },
    })
    // xmax is 0 only on a row this statement inserted.
    .returning({ id: logins.id, isNew: sql<boolean>`xmax = 0` });
  if (!row) throw new Error("saveLogin: the login wasn't written");
  // Re-adding a login replaces credentials a sync may be refreshing: wait for it, under its lock.
  await lockLoginCredentials(tx, workspaceId, row.id);
  await putCredentials(tx, vault, workspaceId, row.id, login.stored);
  const target = { type: "login", id: row.id, label: login.label };
  if (row.isNew) await recordAudit(tx, "login.added", target);
  else await recordAudit(tx, "connection.reconnected", target, "login");
  return row.id;
}

/**
 * Holds a login for the rest of the transaction (a share lock), so removing it waits until this
 * commits. False when it's gone.
 */
export async function holdLogin(tx: ScopedTx, loginId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: logins.id })
    .from(logins)
    .where(eq(logins.id, loginId))
    .for("share");
  return rows.length > 0;
}

/**
 * Links a login to a connection of its provider, tried after the connection's other logins.
 * Linking it again changes nothing. A login of another provider or workspace, or a removed
 * connection, links nothing. Returns whether a link was made.
 */
export async function linkLogin(
  tx: ScopedTx,
  workspaceId: string,
  connectionId: string,
  loginId: string,
): Promise<boolean> {
  // The priority constraint is deferrable, so it can't be the ON CONFLICT target: the next free
  // priority is taken instead, with the connection locked so two links made at once queue rather
  // than pick the same one.
  await tx.execute(sql`
    select 1 from connections where workspace_id = ${workspaceId} and id = ${connectionId}
    for update`);
  const result = await tx.execute(sql`
    insert into connection_logins (workspace_id, connection_id, login_id, provider, priority)
    select l.workspace_id, c.id, l.id, l.provider, coalesce((
      select max(cl.priority) + 1 from connection_logins cl
      where cl.workspace_id = ${workspaceId} and cl.connection_id = ${connectionId}
    ), 0)
    from logins l
    join connections c
      on c.workspace_id = l.workspace_id and c.provider = l.provider and c.id = ${connectionId}
      -- A removed connection, waiting for its purge, is never served again.
      and c.removed_at is null
    where l.workspace_id = ${workspaceId} and l.id = ${loginId}
    on conflict (workspace_id, connection_id, login_id) do nothing`);
  return (result.rowCount ?? 0) > 0;
}

export interface LinkedLogin {
  loginId: string;
  status: (typeof logins.$inferSelect)["status"];
  failures: number;
  /** ISO instant the link may be tried again, or null. */
  notBefore: string | null;
  /** The base error class of the link's last failure, such as "AccessDeniedError", or null. */
  lastError: string | null;
}

export interface LoginSummary {
  id: string;
  provider: string;
  label: string;
  status: (typeof logins.$inferSelect)["status"];
  /** The scopes its sign-in granted, sorted; null where the platform didn't say. */
  grantedScopes: string[] | null;
}

/** One of the workspace's logins, without its credentials, or null if it has none by that id. */
export async function getLogin(tx: ScopedTx, loginId: string): Promise<LoginSummary | null> {
  const [row] = await tx
    .select({
      id: logins.id,
      provider: logins.provider,
      label: logins.label,
      status: logins.status,
      grantedScopes: logins.grantedScopes,
    })
    .from(logins)
    .where(eq(logins.id, loginId));
  return row ?? null;
}

/**
 * The workspace's logins for one provider, or for every provider when none is named, without their
 * credentials: working ones first, then the most recently changed. The saved logins a person can
 * connect another account with, and what Integrations lists for each connector.
 */
export async function listLogins(tx: ScopedTx, provider?: string): Promise<SavedLogin[]> {
  const rows = await tx
    .select({
      id: logins.id,
      provider: logins.provider,
      label: logins.label,
      status: logins.status,
      grantedScopes: logins.grantedScopes,
      updatedAt: logins.updatedAt,
      connections: sql<number>`(
        select count(*)::int from ${connectionLogins}
        where ${connectionLogins.workspaceId} = ${logins.workspaceId}
          and ${connectionLogins.loginId} = ${logins.id}
      )`,
    })
    .from(logins)
    .where(provider === undefined ? undefined : eq(logins.provider, provider))
    // Working ones first: marking a login dead stamps updated_at too.
    .orderBy(sql`${logins.status} = 'ok' desc`, desc(logins.updatedAt), asc(logins.id));
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

export interface SavedLogin extends LoginSummary {
  /** ISO instant it was added or last signed in again. */
  updatedAt: string;
  /** How many connections it serves, in any brand of the workspace. */
  connections: number;
}

/**
 * The brand's connections a login already serves: the accounts that ticking again with this login
 * would change nothing on. Removed connections aren't counted.
 */
export async function loginBrandConnections(
  tx: ScopedTx,
  brandId: string,
  loginId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ id: connections.id })
    .from(connectionLogins)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionLogins.workspaceId),
        eq(connections.id, connectionLogins.connectionId),
      ),
    )
    .where(
      and(
        eq(connectionLogins.loginId, loginId),
        eq(connections.brandId, brandId),
        isNull(connections.removedAt),
      ),
    )
    .orderBy(asc(connections.id));
  return rows.map((r) => r.id);
}

/** The logins linked to a connection, in the order a sync tries them. */
export async function linkedLogins(
  tx: ScopedTx,
  workspaceId: string,
  connectionId: string,
): Promise<LinkedLogin[]> {
  const rows = await tx
    .select({
      loginId: connectionLogins.loginId,
      status: logins.status,
      failures: connectionLogins.failures,
      notBefore: connectionLogins.notBefore,
      lastError: connectionLogins.lastError,
    })
    .from(connectionLogins)
    .innerJoin(
      logins,
      and(
        eq(logins.workspaceId, connectionLogins.workspaceId),
        eq(logins.id, connectionLogins.loginId),
      ),
    )
    .where(
      and(
        eq(connectionLogins.workspaceId, workspaceId),
        eq(connectionLogins.connectionId, connectionId),
      ),
    )
    .orderBy(asc(connectionLogins.priority));
  return rows.map((r) => ({ ...r, notBefore: r.notBefore?.toISOString() ?? null }));
}

/** The login itself is dead: every connection it serves waits for a person to reconnect it. */
export async function markLoginReauth(
  tx: ScopedTx,
  workspaceId: string,
  loginId: string,
): Promise<void> {
  await tx
    .update(logins)
    .set({ status: "reauth_required" })
    .where(and(eq(logins.workspaceId, workspaceId), eq(logins.id, loginId)));
}

const link = (workspaceId: string, connectionId: string, loginId: string) =>
  and(
    eq(connectionLogins.workspaceId, workspaceId),
    eq(connectionLogins.connectionId, connectionId),
    eq(connectionLogins.loginId, loginId),
  );

/**
 * This login couldn't serve this connection. `notBefore` gets the link's failure count after this
 * one, read from the row so a reset earlier in the same run counts. `errorClass` is the error's
 * class name, never its message. A spent login quota waits without counting as a failure.
 */
export async function recordLinkFailure(
  tx: ScopedTx,
  workspaceId: string,
  connectionId: string,
  loginId: string,
  failure: { errorClass: string; notBefore: (failures: number) => Date; countsAsFailure: boolean },
): Promise<void> {
  const [row] = await tx
    .update(connectionLogins)
    .set({
      lastError: failure.errorClass,
      ...(failure.countsAsFailure ? { failures: sql`${connectionLogins.failures} + 1` } : {}),
    })
    .where(link(workspaceId, connectionId, loginId))
    .returning({ failures: connectionLogins.failures });
  if (!row) return;
  await tx
    .update(connectionLogins)
    .set({ notBefore: failure.notBefore(row.failures) })
    .where(link(workspaceId, connectionId, loginId));
}

/** The login served the connection: its link's failures and backoff are cleared. */
export async function recordLinkOk(
  tx: ScopedTx,
  workspaceId: string,
  connectionId: string,
  loginId: string,
  at: Date,
): Promise<void> {
  await tx
    .update(connectionLogins)
    .set({ lastOkAt: at, failures: 0, notBefore: null, lastError: null })
    .where(link(workspaceId, connectionId, loginId));
}

/**
 * Removes a login (ADR 0010, "Removing a login"): its sealed credentials and its links go with it.
 * The connections it was the only login of stay, with their history, and pause until another login
 * is linked; their ids are returned. Locked first, so a connect holding the login (`holdLogin`)
 * finishes before this, or finds it gone. Null when the workspace has no such login. Nothing is
 * revoked at the platform.
 */
export async function removeLogin(
  tx: ScopedTx,
  loginId: string,
): Promise<{ provider: string; leftWithout: string[] } | null> {
  const [login] = await tx
    .select({ id: logins.id, provider: logins.provider, label: logins.label })
    .from(logins)
    .where(eq(logins.id, loginId))
    .for("update");
  if (!login) return null;
  const rows = await tx.execute<{ connection_id: string }>(sql`
    select cl.connection_id from connection_logins cl
    where cl.login_id = ${loginId}
      and not exists (
        select 1 from connection_logins other
        where other.workspace_id = cl.workspace_id
          and other.connection_id = cl.connection_id
          and other.login_id <> cl.login_id
      )
    order by cl.connection_id`);
  // Credentials and links cascade with it.
  await tx.delete(logins).where(eq(logins.id, loginId));
  const target = { type: "login", id: login.id, label: login.label };
  await recordAudit(tx, "login.removed", target, "removed");
  return { provider: login.provider, leftWithout: rows.rows.map((r) => r.connection_id) };
}

export interface ProviderConnection {
  id: string;
  brandId: string;
  brandName: string;
  externalAccountId: string;
  /** The account's name as the platform gave it: data, never markup or instructions. */
  name: string;
  /** Whether the login asked about serves it. */
  servedByLogin: boolean;
  /** How many logins serve it, that one included. */
  logins: number;
}

/**
 * Every connection of a provider across the workspace's brands, by brand name and account name,
 * and whether one login serves each: what mapping a login's accounts to brands links instead of
 * adding again (ADR 0010), and what removing the login would leave with no login. Removed
 * connections and archived brands are left out.
 */
export async function providerConnections(
  tx: ScopedTx,
  provider: string,
  loginId: string,
): Promise<ProviderConnection[]> {
  return tx
    .select({
      id: connections.id,
      brandId: brands.id,
      brandName: brands.name,
      externalAccountId: connections.externalAccountId,
      name: connections.name,
      servedByLogin: sql<boolean>`exists (
        select 1 from ${connectionLogins}
        where ${connectionLogins.workspaceId} = ${connections.workspaceId}
          and ${connectionLogins.connectionId} = ${connections.id}
          and ${connectionLogins.loginId} = ${loginId}
      )`,
      logins: sql<number>`(
        select count(*)::int from ${connectionLogins}
        where ${connectionLogins.workspaceId} = ${connections.workspaceId}
          and ${connectionLogins.connectionId} = ${connections.id}
      )`,
    })
    .from(connections)
    .innerJoin(
      brands,
      and(eq(brands.workspaceId, connections.workspaceId), eq(brands.id, connections.brandId)),
    )
    .where(
      and(
        eq(connections.provider, provider),
        isNull(connections.removedAt),
        isNull(brands.archivedAt),
      ),
    )
    .orderBy(asc(brands.name), asc(brands.id), asc(connections.name), asc(connections.id));
}
