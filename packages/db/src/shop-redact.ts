// Shopify's shop/redact: 48 hours after a store uninstalls the app, Shopify asks for its data to be
// erased. Run inside withWorkspace, once for each workspace: RLS keeps every statement to it.
import { and, eq, inArray, notExists } from "drizzle-orm";
import { connectionLogins, connections, loginCredentials, logins } from "./schema/connections.ts";
import { credentialsContext } from "./secrets/credentials.ts";
import type { Vault } from "./secrets/vault.ts";
import type { ScopedTx } from "./tenant.ts";

/** A store's own domain, as Shopify names it and as its connections record it. */
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export interface ShopRedaction {
  connections: number;
  logins: number;
}

const unlinked = (tx: ScopedTx) =>
  notExists(
    tx
      .select({ one: connectionLogins.loginId })
      .from(connectionLogins)
      .where(eq(connectionLogins.loginId, logins.id)),
  );

/**
 * Erases everything Backcast holds from one Shopify store in this workspace:
 *
 * - its connections, which take all their data with them (raw, wh and agg rows, sync state and
 *   effort links cascade);
 * - every Shopify login whose credentials are for the store and that no other connection uses,
 *   with its sealed credentials. That includes a login saved at sign-in but never connected:
 *   those are found by opening their credentials, which name the store.
 *
 * Every connection to the store goes, whichever Shopify app granted it: credentials don't record
 * the app, and erasing too much is the safe side of a privacy request.
 */
export async function redactShopifyShop(
  tx: ScopedTx,
  vault: Vault,
  shopDomain: string,
): Promise<ShopRedaction> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  const ofShop = and(
    eq(connections.provider, "shopify"),
    eq(connections.externalAccountId, shopDomain),
  );
  const used = await tx
    .selectDistinct({ loginId: connectionLogins.loginId })
    .from(connectionLogins)
    .where(
      inArray(
        connectionLogins.connectionId,
        tx.select({ id: connections.id }).from(connections).where(ofShop),
      ),
    );
  const gone = await tx.delete(connections).where(ofShop).returning({ id: connections.id });

  // Logins left with no connection: those that served only this store, and any never connected.
  const loose = await tx
    .select({ id: logins.id, sealed: loginCredentials.sealed })
    .from(logins)
    .leftJoin(
      loginCredentials,
      and(
        eq(loginCredentials.workspaceId, logins.workspaceId),
        eq(loginCredentials.loginId, logins.id),
      ),
    )
    .where(and(eq(logins.provider, "shopify"), unlinked(tx)));
  const wasUsed = new Set(used.map((u) => u.loginId));
  const doomed: string[] = [];
  for (const login of loose) {
    if (wasUsed.has(login.id)) {
      doomed.push(login.id);
      continue;
    }
    if (!login.sealed) continue;
    const opened = await vault.decrypt(tx, login.sealed, credentialsContext(login.id));
    const credentials: unknown = JSON.parse(opened.reveal());
    if (
      typeof credentials === "object" &&
      credentials !== null &&
      (credentials as { shop?: unknown }).shop === shopDomain
    ) {
      doomed.push(login.id);
    }
  }
  if (doomed.length > 0) await tx.delete(logins).where(inArray(logins.id, doomed));
  return { connections: gone.length, logins: doomed.length };
}
