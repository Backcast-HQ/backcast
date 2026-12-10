// Moving Shopify logins onto expiring offline tokens. A login made by signing in before them held
// a token that never expires, keyed by a fingerprint of that token; a sign-in now gets new tokens
// every time, so its login is keyed by the app's grant on the shop instead. Signing in again
// re-keys the old login, so the connections it serves keep it.
import { and, eq, isNull } from "drizzle-orm";
import { connectionLogins, connections, loginCredentials, logins } from "./schema/connections.ts";
import { credentialsContext } from "./secrets/credentials.ts";
import type { Vault } from "./secrets/vault.ts";
import { PASTED_SHOPIFY_APP, shopifyLoginsFor } from "./shop-redact.ts";
import type { ScopedTx } from "./tenant.ts";

/**
 * Before saving a Shopify sign-in under `identityKey`: when no login has that key yet, gives it to
 * the newest login for the same shop that signing in through the same app made with a token that
 * never expires (or that records no app, as sign-ins did before apps were recorded). A pasted
 * token's login is the store's own app, and stays as it is. Returns the re-keyed login's id, if
 * any. Run inside withWorkspace.
 */
export async function adoptShopifyLogin(
  tx: ScopedTx,
  vault: Vault,
  grant: { shop: string; clientId: string; identityKey: string },
): Promise<string | null> {
  const [taken] = await tx
    .select({ id: logins.id })
    .from(logins)
    .where(and(eq(logins.provider, "shopify"), eq(logins.identityKey, grant.identityKey)));
  if (taken) return null;
  const older = (await shopifyLoginsFor(tx, vault, grant.shop))
    .filter((l) => {
      const c = l.credentials as {
        clientId?: unknown;
        refreshToken?: unknown;
        clientSecret?: unknown;
      } | null;
      // Not a pasted app's client ID and secret: that login is the store's own, not a sign-in.
      return (
        c !== null &&
        c.refreshToken === undefined &&
        c.clientSecret === undefined &&
        c.clientId !== PASTED_SHOPIFY_APP &&
        (c.clientId === undefined || c.clientId === grant.clientId)
      );
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const login = older[0];
  if (!login) return null;
  await tx
    .update(logins)
    .set({ identityKey: grant.identityKey, updatedAt: new Date() })
    .where(eq(logins.id, login.id));
  return login.id;
}

/**
 * A Shopify sign-in that still holds a non-expiring offline token: no expiry, no refresh token,
 * and not a pasted token or a pasted app's own client id and secret. A sign-in saved before apps
 * were recorded has no client id, and counts too.
 */
export function isNonExpiringShopifySignIn(credentials: unknown, expiresAt: Date | null): boolean {
  if (expiresAt !== null) return false;
  if (credentials === null || typeof credentials !== "object") return false;
  const c = credentials as {
    clientId?: unknown;
    refreshToken?: unknown;
    clientSecret?: unknown;
  };
  if (c.refreshToken !== undefined || c.clientSecret !== undefined) return false;
  if (c.clientId === PASTED_SHOPIFY_APP) return false;
  return c.clientId === undefined || (typeof c.clientId === "string" && c.clientId.length > 0);
}

/**
 * Connections served by a Shopify sign-in that still holds a non-expiring token. Opens those
 * logins' credentials and returns connection ids only, never the credentials. A removed connection
 * is left out. Run inside withWorkspace.
 */
export async function shopifyConnectionsToReconnect(tx: ScopedTx, vault: Vault): Promise<string[]> {
  const rows = await tx
    .select({
      connectionId: connections.id,
      loginId: logins.id,
      sealed: loginCredentials.sealed,
    })
    .from(connectionLogins)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, connectionLogins.workspaceId),
        eq(connections.id, connectionLogins.connectionId),
      ),
    )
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
        eq(loginCredentials.workspaceId, logins.workspaceId),
        eq(loginCredentials.loginId, logins.id),
      ),
    )
    .where(
      and(
        eq(logins.provider, "shopify"),
        isNull(connections.removedAt),
        isNull(loginCredentials.expiresAt),
      ),
    );
  const judged = new Map<string, boolean>();
  const reconnect = new Set<string>();
  for (const row of rows) {
    let yes = judged.get(row.loginId);
    if (yes === undefined) {
      try {
        const opened = await vault.decrypt(tx, row.sealed, credentialsContext(row.loginId));
        yes = isNonExpiringShopifySignIn(JSON.parse(opened.reveal()) as unknown, null);
      } catch {
        yes = false;
      }
      judged.set(row.loginId, yes);
    }
    if (yes) reconnect.add(row.connectionId);
  }
  return [...reconnect];
}
