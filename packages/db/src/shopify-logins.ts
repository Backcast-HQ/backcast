// Moving Shopify logins onto expiring offline tokens. A login made by signing in before them held
// a token that never expires, keyed by a fingerprint of that token; a sign-in now gets new tokens
// every time, so its login is keyed by the app's grant on the shop instead. Signing in again
// re-keys the old login, so the connections it serves keep it.
import { and, eq } from "drizzle-orm";
import { logins } from "./schema/connections.ts";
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
