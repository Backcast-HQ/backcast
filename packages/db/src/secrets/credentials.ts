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
 * 2026-12-01) refresh hourly with the app's secret. A sign-in from before that, with no refresh
 * token yet, is lent the same secret so this read can exchange the non-expiring token.
 */
const APP_SECRETS: Readonly<Record<string, { kind: PlatformAppKind; field: string }>> = {
  shopify: { kind: "shopify", field: "clientSecret" },
};

/**
 * Set on the opened credentials of a Shopify sign-in that still holds a non-expiring offline
 * token, and nowhere else. The connector's refresh reads this same property and exchanges the
 * token. Never saved with the login.
 */
const EXCHANGE_OFFLINE_TOKEN = "exchangeOfflineToken";

/** How long after Shopify refused an exchange before the next read asks again. */
const EXCHANGE_RETRY_AFTER_MS = 24 * 60 * 60_000;

/** Client IDs that name no workspace app (a token pasted from the store's own custom app). */
const NOT_AN_APP = new Set(["pasted"]);

async function withAppSecret(
  tx: ScopedTx,
  vault: Vault,
  app: { kind: PlatformAppKind; field: string },
  credentials: unknown,
): Promise<{ credentials: unknown; lent: boolean }> {
  const as = (c: unknown) => ({ credentials: c, lent: false });
  if (credentials === null || typeof credentials !== "object") return as(credentials);
  const record = credentials as {
    clientId?: unknown;
    refreshToken?: unknown;
    accessToken?: unknown;
  };
  const { clientId, refreshToken } = record;
  if (typeof clientId !== "string" || NOT_AN_APP.has(clientId)) return as(credentials);
  const ownSecret = (credentials as Record<string, unknown>)[app.field];
  // A pasted app's client ID and secret (no refresh token) are the login's own, kept as they are.
  if (refreshToken === undefined && typeof ownSecret === "string") return as(credentials);
  // A sign-in from before expiring tokens. Lend the secret so the connector can exchange the
  // offline token on this read. No secret in the workspace: leave the token as it is. It still
  // works until Shopify refuses it, and a failed lend must not mark the login for a sign-in.
  if (refreshToken === undefined) {
    if (typeof record.accessToken !== "string" || record.accessToken.length === 0) {
      return as(credentials);
    }
    // Shopify refused the exchange lately: the token is kept and still used, and asked about again
    // a day later rather than on every read.
    const refusedAt = (credentials as Record<string, unknown>).offlineExchangeRefusedAt;
    if (
      typeof refusedAt === "string" &&
      Date.now() - Date.parse(refusedAt) < EXCHANGE_RETRY_AFTER_MS
    ) {
      return as(credentials);
    }
    const secret = await platformAppSecret(tx, vault, app.kind, clientId);
    if (secret === null) return as(credentials);
    const bare = without(credentials, app.field) as Record<string, unknown>;
    return {
      credentials: { ...bare, [app.field]: secret, [EXCHANGE_OFFLINE_TOKEN]: true },
      lent: true,
    };
  }
  const secret = await platformAppSecret(tx, vault, app.kind, clientId);
  const bare = without(credentials, app.field) as Record<string, unknown>;
  // Last, as the connector's schema lists it, so both put keys in the same order.
  return { credentials: secret === null ? bare : { ...bare, [app.field]: secret }, lent: true };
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
        const lends = login ? APP_SECRETS[login.provider] : undefined;
        const parsed = JSON.parse(opened.reveal()) as unknown;
        const { credentials, lent } = lends
          ? await withAppSecret(tx, vault, lends, parsed)
          : { credentials: parsed, lent: false };
        const exchange =
          credentials !== null &&
          typeof credentials === "object" &&
          (credentials as Record<string, unknown>)[EXCHANGE_OFFLINE_TOKEN] === true;
        const stored: StoredLoginCredentials = {
          credentials,
          // Due at once, so this read exchanges the token. Nothing is written until that exchange
          // is saved, so a refusal leaves the stored token unchanged.
          expiresAt: exchange ? "1970-01-01T00:00:00.000Z" : (row.expiresAt?.toISOString() ?? null),
        };
        let open = true;
        const save = async (next: StoredLoginCredentials) => {
          if (!open)
            throw new Error(`credentials for login ${loginId}: save called after the lock`);
          // A lent secret stays with the app, and the exchange mark is only for this open.
          const credentials = without(next.credentials, EXCHANGE_OFFLINE_TOKEN);
          const kept =
            lends && lent
              ? { ...next, credentials: without(credentials, lends.field) }
              : { ...next, credentials };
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
