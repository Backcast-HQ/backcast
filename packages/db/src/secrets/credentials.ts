// A login's credentials, sealed by the vault (ADR 0006) and read only by the worker (ADR 0010).
// This is the core's side of the SDK's CredentialStore: the same shape, kept here so the database
// package doesn't depend on the SDK.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { loginCredentials } from "../schema/connections.ts";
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
        const stored: StoredLoginCredentials = {
          credentials: JSON.parse(opened.reveal()) as unknown,
          expiresAt: row.expiresAt?.toISOString() ?? null,
        };
        let open = true;
        const save = async (next: StoredLoginCredentials) => {
          if (!open)
            throw new Error(`credentials for login ${loginId}: save called after the lock`);
          await db.tenant.withWorkspace(workspaceId, (saveTx) =>
            putCredentials(saveTx, vault, workspaceId, loginId, next),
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
