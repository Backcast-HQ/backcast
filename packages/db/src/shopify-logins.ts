// Moving Shopify logins onto expiring offline tokens. A login made by signing in before them held
// a token that never expires, keyed by a fingerprint of that token; a sign-in now gets new tokens
// every time, so its login is keyed by the app's grant on the shop instead. Signing in again
// re-keys the old login, so the connections it serves keep it.
import { and, asc, eq, isNull } from "drizzle-orm";
import { connectionLogins, connections, loginCredentials, logins } from "./schema/connections.ts";
import { platformApps } from "./schema/platform-apps.ts";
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
 * Connections a person should reconnect before Shopify refuses non-expiring tokens: ones whose
 * every working login is a sign-in still holding a non-expiring token that won't move on its own.
 * A sync exchanges such a token itself (#139) on the first login it uses, while the connection
 * loads data, that login's app is still in the workspace and Shopify hasn't refused the exchange, so those aren't named. Nor is a
 * connection with any working login that's fine: an expiring sign-in or pasted app, or a pasted
 * token (a custom app's, which Shopify keeps accepting). A login that already needs signing in is
 * the login note's to say. Opens only logins with no expiry, and returns connection ids, never
 * credentials. A removed connection is left out. Run inside withWorkspace; `brandId` keeps it to
 * one brand.
 */
export async function shopifyConnectionsToReconnect(
  tx: ScopedTx,
  vault: Vault,
  opts: { brandId?: string } = {},
): Promise<string[]> {
  const rows = await tx
    .select({
      connectionId: connections.id,
      enabled: connections.enabled,
      loginId: logins.id,
      expiresAt: loginCredentials.expiresAt,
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
        eq(logins.status, "ok"),
        isNull(connections.removedAt),
        ...(opts.brandId === undefined ? [] : [eq(connections.brandId, opts.brandId)]),
      ),
    )
    // A sync uses its first working login, in this order, so that's the one that gets exchanged.
    .orderBy(asc(connectionLogins.priority));
  const apps = new Set(
    (
      await tx
        .select({ clientId: platformApps.clientId })
        .from(platformApps)
        .where(eq(platformApps.kind, "shopify"))
    ).map((a) => a.clientId),
  );
  // Each login opened once, however many connections it serves.
  const opened = new Map<string, OldSignIn | "fine">();
  const judge = async (row: (typeof rows)[number]): Promise<OldSignIn | "fine"> => {
    if (row.expiresAt !== null) return "fine";
    const known = opened.get(row.loginId);
    if (known) return known;
    let found: OldSignIn | "fine" = "fine";
    try {
      const open = await vault.decrypt(tx, row.sealed, credentialsContext(row.loginId));
      const credentials = JSON.parse(open.reveal()) as unknown;
      if (isNonExpiringShopifySignIn(credentials, null)) {
        const c = credentials as { clientId?: unknown; offlineExchangeRefusedAt?: unknown };
        found = {
          clientId: typeof c.clientId === "string" ? c.clientId : null,
          refused: c.offlineExchangeRefusedAt !== undefined,
        };
      }
    } catch {
      // Can't be opened: no hint either way. The sync says what's wrong with it.
    }
    opened.set(row.loginId, found);
    return found;
  };
  const byConnection = new Map<string, { enabled: boolean; old: OldSignIn[]; fine: boolean }>();
  for (const row of rows) {
    const entry = byConnection.get(row.connectionId) ?? {
      enabled: row.enabled,
      old: [],
      fine: false,
    };
    const judged = await judge(row);
    if (judged === "fine") entry.fine = true;
    else entry.old.push(judged);
    byConnection.set(row.connectionId, entry);
  }
  const reconnect: string[] = [];
  for (const [connectionId, { enabled, old, fine }] of byConnection) {
    if (fine || old.length === 0) continue;
    // Only the first is exchanged; once it is, the connection has a fine login.
    const [first] = old;
    const movesItself =
      first !== undefined &&
      enabled &&
      !first.refused &&
      first.clientId !== null &&
      apps.has(first.clientId);
    if (!movesItself) reconnect.push(connectionId);
  }
  return reconnect;
}

interface OldSignIn {
  /** The app it was granted to, or null for a sign-in saved before apps were recorded. */
  clientId: string | null;
  /** Shopify refused to exchange it lately. */
  refused: boolean;
}
