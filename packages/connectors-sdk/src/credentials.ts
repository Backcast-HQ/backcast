import { isInstant, PermanentError } from "./errors.ts";
import type { ConnectorContext, ConnectorDefinition } from "./types.ts";

/** Refresh this long before credentials expire, so a run never starts on a dying token. */
export const REFRESH_MARGIN_SECONDS = 300;

/** Credentials as stored for a login, with when they stop working. */
export interface StoredCredentials<Credentials = unknown> {
  credentials: Credentials;
  /** ISO instant the access token expires, or null if it doesn't (an API key). */
  expiresAt: string | null;
}

/**
 * Where the core keeps a login's credentials, encrypted (ADR 0010). `withLock` holds a lock per
 * login (a Postgres advisory lock in the core) for the whole read, refresh and save, so two
 * workers never both spend a refresh token that rotates (Shopify, Klaviyo, Google), even when
 * they're syncing different connections that share the login.
 */
export interface CredentialStore<Credentials = unknown> {
  withLock<T>(
    loginId: string,
    fn: (
      stored: StoredCredentials<Credentials>,
      save: (next: StoredCredentials<Credentials>) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
}

export type RefreshContext<Credentials = unknown> = Pick<
  ConnectorContext<unknown, Credentials>,
  "loginId" | "credentials" | "http" | "log" | "signal"
>;

/**
 * Returns credentials good for at least the refresh margin, refreshing them first if not. Pass
 * `rejected` with the credentials the platform just refused (a 401 before expiry): they're
 * refreshed only if they're still the stored ones, so callers that queued on the lock behind a
 * refresh don't each refresh again. The result is saved inside the lock before it's returned, so a
 * rotated refresh token is never lost to a crash after use. A connector without a `refresh` hook
 * gets its stored credentials unchanged.
 */
export async function freshCredentials<C, K>(
  connector: ConnectorDefinition<C, K>,
  store: CredentialStore<K>,
  ctx: Omit<RefreshContext<K>, "credentials">,
  opts: { now: string; rejected?: K },
): Promise<K> {
  if (!isInstant(opts.now)) throw new Error("freshCredentials: now must be an ISO instant");
  const nowMs = Date.parse(opts.now);
  const { refresh } = connector;
  return store.withLock(ctx.loginId, async (stored, save) => {
    if (refresh === undefined) return stored.credentials;
    const marginMs = (connector.refreshMarginSeconds ?? REFRESH_MARGIN_SECONDS) * 1000;
    const rejected =
      opts.rejected !== undefined &&
      JSON.stringify(opts.rejected) === JSON.stringify(stored.credentials);
    // An expiry that isn't an ISO instant counts as due (NaN fails the comparison below).
    const expiresMs =
      stored.expiresAt === null
        ? Infinity
        : isInstant(stored.expiresAt)
          ? Date.parse(stored.expiresAt)
          : Number.NaN;
    if (!rejected && expiresMs - nowMs >= marginMs) return stored.credentials;

    const next = await refresh({ ...ctx, credentials: stored.credentials });
    const parsed = connector.credentialsSchema.safeParse(next.credentials);
    const expiryOk =
      next.expiresAt === null || (isInstant(next.expiresAt) && Date.parse(next.expiresAt) > nowMs);
    if (!parsed.success || !expiryOk) {
      // The platform has likely spent the old refresh token, so keep what it returned, due at
      // once, for the fixed connector to use. This is a connector bug, not a reauth. Never put the
      // credentials, or a schema error that quotes them, in the message.
      await save({ credentials: next.credentials, expiresAt: opts.now });
      throw new PermanentError(
        `${connector.id} refresh returned ${parsed.success ? "a bad or past expiresAt" : "credentials that fail the schema"}`,
      );
    }
    const expiresAt = next.expiresAt === null ? null : new Date(next.expiresAt).toISOString();
    await save({ credentials: parsed.data, expiresAt });
    ctx.log("credentials refreshed", { expiresAt });
    if (expiresAt !== null && Date.parse(expiresAt) - nowMs < marginMs) {
      ctx.log("refreshed token expires within the refresh margin; lower refreshMarginSeconds", {
        expiresAt,
      });
    }
    return parsed.data;
  });
}
