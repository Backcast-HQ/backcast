// Shopify's shop/redact: 48 hours after a store uninstalls the app, Shopify asks for its data to be
// erased. Run inside withWorkspace, once for each workspace: RLS keeps every statement to it.
import { and, eq, inArray, notExists } from "drizzle-orm";
import { connectionLogins, connections, logins } from "./schema/connections.ts";
import type { ScopedTx } from "./tenant.ts";

/** A store's own domain, as Shopify names it and as its connections record it. */
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export interface ShopRedaction {
  connections: number;
  logins: number;
}

/**
 * Deletes the workspace's connections to the store, which takes all their data with them (raw,
 * wh and agg rows, sync state and effort links cascade), then the Shopify logins they used that
 * no other connection uses, with their sealed credentials.
 */
export async function redactShopifyShop(tx: ScopedTx, shopDomain: string): Promise<ShopRedaction> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  const shopConnections = tx
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.provider, "shopify"), eq(connections.externalAccountId, shopDomain)));
  const used = await tx
    .selectDistinct({ loginId: connectionLogins.loginId })
    .from(connectionLogins)
    .where(inArray(connectionLogins.connectionId, shopConnections));
  const gone = await tx
    .delete(connections)
    .where(and(eq(connections.provider, "shopify"), eq(connections.externalAccountId, shopDomain)))
    .returning({ id: connections.id });
  const loginIds = used.map((u) => u.loginId);
  const freed =
    loginIds.length === 0
      ? []
      : await tx
          .delete(logins)
          .where(
            and(
              eq(logins.provider, "shopify"),
              inArray(logins.id, loginIds),
              notExists(
                tx
                  .select({ one: connectionLogins.loginId })
                  .from(connectionLogins)
                  .where(eq(connectionLogins.loginId, logins.id)),
              ),
            ),
          )
          .returning({ id: logins.id });
  return { connections: gone.length, logins: freed.length };
}
