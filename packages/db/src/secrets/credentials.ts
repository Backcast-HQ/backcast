// A login's credentials, sealed by the vault (ADR 0006) and read only by the worker (ADR 0010).
// This is the core's side of the SDK's CredentialStore: the same shape, kept here so the database
// package doesn't depend on the SDK.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { platformAppSecret } from "../platform-apps.ts";
import { loginCredentials, logins } from "../schema/connections.ts";
import type { PlatformAppKind } from "../schema/platform-apps.ts";
import { postgresError, type Connection, type ScopedTx } from "../tenant.ts";
import type { Vault } from "./vault.ts";

export interface StoredLoginCredentials {
  credentials: unknown;
  /** ISO instant the access token expires, or null if it doesn't. */
  expiresAt: string | null;
}

/** No credentials are stored for the login: it was never completed, or was removed. */
export class MissingCredentialsError extends Error {
  override readonly name = "MissingCredentialsError";
  constructor(loginId: string) {
    super(`login ${loginId} has no stored credentials`);
  }
}

// The vault binds each ciphertext to this, so credentials only open for their own login.
export const credentialsContext = (loginId: string) => `login:${loginId}:credentials`;
const context = credentialsContext;

const storedSchema = z.object({
  credentials: z.custom<unknown>((v) => v !== undefined, "credentials are missing"),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
});

/** Seals and stores a login's credentials, replacing any it had. Run inside withWorkspace. */
export async function putCredentials(
  tx: ScopedTx,
  vault: Vault,
  workspaceId: string,
  loginId: string,
  stored: StoredLoginCredentials,
): Promise<void> {
  const checked = storedSchema.safeParse(stored);
  // Never quote the value: it's a credential.
  if (!checked.success) {
    throw new Error(`credentials for login ${loginId}: ${checked.error.issues[0]?.message}`);
  }
  const sealed = await vault.encrypt(tx, JSON.stringify(stored.credentials), context(loginId));
  const expiresAt = stored.expiresAt === null ? null : new Date(stored.expiresAt);
  await tx
    .insert(loginCredentials)
    .values({ workspaceId, loginId, sealed, expiresAt })
    .onConflictDoUpdate({
      target: [loginCredentials.workspaceId, loginCredentials.loginId],
      set: { sealed, expiresAt, updatedAt: new Date() },
    });
}

/**
 * Takes the login's credentials lock until the transaction ends: the same lock a sync holds while
 * it reads, refreshes and saves (ADR 0010), so a write of new credentials never interleaves with a
 * refresh.
 */
export async function lockLoginCredentials(
  tx: ScopedTx,
  workspaceId: string,
  loginId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`credentials:${workspaceId}:${loginId}`}, 0))`,
  );
}

/** Another worker held the login's credentials lock for longer than LOCK_WAIT. Try later. */
export class CredentialsBusyError extends Error {
  override readonly name = "CredentialsBusyError";
  constructor(loginId: string, options?: ErrorOptions) {
    super(`login ${loginId}: credentials are locked by another run`, options);
  }
}

/**
 * Logins that refresh with their workspace app's secret rather than a copy of it: the login
 * records the app's client ID, and the store lends the secret to the connector while the login is
 * open, never saving it with the login. One copy of the secret, so rotating it in Settings, Apps
 * reaches every login at once. Shopify's expiring offline tokens (every app made since
 * 2026-12-01) refresh hourly with the app's secret.
 */
const APP_SECRETS: Readonly<Record<string, { kind: PlatformAppKind; field: string }>> = {
  shopify: { kind: "shopify", field: "clientSecret" },
};

/** Client IDs that name no workspace app (a token pasted from the store's own custom app). */
const NOT_AN_APP = new Set(["pasted"]);

async function withAppSecret(
  tx: ScopedTx,
  vault: Vault,
  lent: { kind: PlatformAppKind; field: string },
  credentials: unknown,
): Promise<unknown> {
  if (credentials === null || typeof credentials !== "object") return credentials;
  const { clientId, refreshToken } = credentials as { clientId?: unknown; refreshToken?: unknown };
  // Only a login with something to refresh, granted to one of the workspace's apps.
  if (typeof clientId !== "string" || NOT_AN_APP.has(clientId) || refreshToken === undefined) {
    return credentials;
  }
  const secret = await platformAppSecret(tx, vault, lent.kind, clientId);
  const bare = without(credentials, lent.field) as Record<string, unknown>;
  // Last, as the connector's schema lists it, so both put keys in the same order.
  return secret === null ? bare : { ...bare, [lent.field]: secret };
}

function without(credentials: unknown, field: string): unknown {
  if (credentials === null || typeof credentials !== "object") return credentials;
  const { [field]: _dropped, ...rest } = credentials as Record<string, unknown>;
  return rest;
}

/** How long to wait for another holder before giving up with CredentialsBusyError. */
const LOCK_WAIT_SECONDS = 30;
/**
 * The lock's transaction sits idle while the holder calls the platform. Past this, Postgres ends
 * it and frees the lock, so a hung token endpoint can't hold a login forever.
 */
const LOCK_HOLD = "120s";

/**
 * The SDK's CredentialStore for one workspace. `withLock` holds a lock per login in its own
 * transaction while `fn` runs, so a read, a refresh and its save never interleave with another
 * worker's, even one syncing another connection of the same login: a rotating refresh token is
 * spent once. Each `save` commits at once in a transaction of its own, so a refreshed token is
 * durable before it's used, and survives `fn` throwing later.
 */
export function credentialStore(
  db: Connection,
  vault: Vault,
  workspaceId: string,
  opts: { lockWaitSeconds?: number } = {},
) {
  const lockWait = `${opts.lockWaitSeconds ?? LOCK_WAIT_SECONDS}s`;
  return {
    withLock<T>(
      loginId: string,
      fn: (
        stored: StoredLoginCredentials,
        save: (next: StoredLoginCredentials) => Promise<void>,
      ) => Promise<T>,
    ): Promise<T> {
      return db.tenant.withWorkspace(workspaceId, async (tx) => {
        await tx.execute(sql`select set_config('lock_timeout', ${lockWait}, true)`);
        await tx.execute(
          sql`select set_config('idle_in_transaction_session_timeout', ${LOCK_HOLD}, true)`,
        );
        try {
          await lockLoginCredentials(tx, workspaceId, loginId);
        } catch (error) {
          if (postgresError(error)?.code === "55P03") {
            throw new CredentialsBusyError(loginId, { cause: error });
          }
          throw error;
        }
        const [row] = await tx
          .select({ sealed: loginCredentials.sealed, expiresAt: loginCredentials.expiresAt })
          .from(loginCredentials)
          .where(
            and(
              eq(loginCredentials.workspaceId, workspaceId),
              eq(loginCredentials.loginId, loginId),
            ),
          );
        if (!row) throw new MissingCredentialsError(loginId);
        const opened = await vault.decrypt(tx, row.sealed, context(loginId));
        const [login] = await tx
          .select({ provider: logins.provider })
          .from(logins)
          .where(eq(logins.id, loginId));
        const lent = login ? APP_SECRETS[login.provider] : undefined;
        const credentials = JSON.parse(opened.reveal()) as unknown;
        const stored: StoredLoginCredentials = {
          credentials: lent ? await withAppSecret(tx, vault, lent, credentials) : credentials,
          expiresAt: row.expiresAt?.toISOString() ?? null,
        };
        let open = true;
        const save = async (next: StoredLoginCredentials) => {
          if (!open)
            throw new Error(`credentials for login ${loginId}: save called after the lock`);
          const kept = lent
            ? { ...next, credentials: without(next.credentials, lent.field) }
            : next;
          await db.tenant.withWorkspace(workspaceId, (saveTx) =>
            putCredentials(saveTx, vault, workspaceId, loginId, kept),
          );
        };
        try {
          return await fn(stored, save);
        } finally {
          open = false;
        }
      });
    },
  };
}
