// Shopify's shop/redact: 48 hours after a store uninstalls the app, Shopify asks for the data the
// app got from it to be erased. Run inside withWorkspace, once for each workspace: RLS keeps every
// statement to it.
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { connectionLogins, connections, loginCredentials, logins } from "./schema/connections.ts";
import { credentialsContext } from "./secrets/credentials.ts";
import type { Vault } from "./secrets/vault.ts";
import type { ScopedTx } from "./tenant.ts";

/** A uuid no row has, so an empty list still makes valid SQL. */
const NONE = "00000000-0000-0000-0000-000000000000";

/**
 * The client id recorded with a pasted Shopify token: it came from the store's own custom app, not
 * Backcast's sign-in app, so shop/redact keeps it. The connector reads a client id only alongside
 * a refresh token and secret, which a pasted login doesn't have.
 */
export const PASTED_SHOPIFY_APP = "pasted";

/** A store's own domain, as Shopify names it and as its connections record it. */
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export interface ShopRedaction {
  connections: number;
  logins: number;
  /** Shopify logins whose credentials wouldn't open, so couldn't be checked: left alone, with
   * every connection they serve. */
  unreadable: number;
  /**
   * Shopify logins for the store this can't judge, left alone with every connection they serve:
   * one that records no app (saved before apps were recorded, signed in or pasted), one granted
   * to a different app, or one made after the uninstall (the store came back).
   */
  unclear: number;
  /** Connections to the store with no login, so no telling which app loaded them. Left alone. */
  loose: number;
}

/**
 * Erases what Backcast's Shopify app `app.clientId` got from one store in this workspace, before
 * the uninstall. A pasted login (the store's own custom app) is someone else's; one that won't
 * open, records no app or another, came after the uninstall, or holds a token Shopify still
 * honours can't be judged. Those stay, with
 * what they serve. Everything else for the store goes:
 *
 * - the Shopify logins for the store, connected or not, with their sealed credentials;
 * - the store's connections those logins serve, which take all their data with them (raw, wh and
 *   agg rows, sync state and effort links cascade). A connection with no login is reported, not
 *   erased.
 *
 * A connection a pasted login serves isn't this app's data, and stays, even when one of our logins
 * served it too: it only loses that login.
 */
export async function redactShopifyShop(
  tx: ScopedTx,
  vault: Vault,
  shopDomain: string,
  app: {
    /** The app the store uninstalled: the one whose secret signed the request. */
    clientId: string;
    /** No later than the uninstall: logins made after it are the store's new consent. */
    uninstalledBy: Date;
    /**
     * Asks Shopify whether a login's token still works. Only "revoked" is erased: a live token
     * means the store is installed (again), so the login is its consent, whatever the request says.
     */
    grant: (credentials: unknown) => Promise<"revoked" | "live" | "unknown">;
  },
): Promise<ShopRedaction> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  const shopify = await tx
    .select({ id: logins.id, createdAt: logins.createdAt, sealed: loginCredentials.sealed })
    .from(logins)
    .innerJoin(
      loginCredentials,
      and(
        eq(loginCredentials.workspaceId, logins.workspaceId),
        eq(loginCredentials.loginId, logins.id),
      ),
    )
    .where(eq(logins.provider, "shopify"));
  const ours: string[] = [];
  const theirs: string[] = [];
  let unreadable = 0;
  let unclear = 0;
  for (const login of shopify) {
    let credentials: unknown;
    try {
      const opened = await vault.decrypt(tx, login.sealed, credentialsContext(login.id));
      credentials = JSON.parse(opened.reveal());
    } catch {
      // Can't tell whose it is, so it's kept, and so is anything it serves: a person checks.
      unreadable += 1;
      theirs.push(login.id);
      continue;
    }
    const c = (credentials ?? {}) as { shop?: unknown; clientId?: unknown };
    if (c.shop !== shopDomain) continue;
    if (c.clientId === PASTED_SHOPIFY_APP) {
      theirs.push(login.id); // the store's own custom app
    } else if (
      c.clientId === app.clientId &&
      login.createdAt <= app.uninstalledBy &&
      (await app.grant(credentials)) === "revoked"
    ) {
      ours.push(login.id);
    } else {
      // No app recorded, another app, signed in again since, or Shopify still honours (or
      // couldn't say about) its token: kept for a person to judge.
      unclear += 1;
      theirs.push(login.id);
    }
  }

  // The store's connections our logins serve, unless another login serves them too: those stay,
  // and only lose ours (their links go with them).
  const servedByOurs = tx
    .select({ id: connectionLogins.connectionId })
    .from(connectionLogins)
    .where(inArray(connectionLogins.loginId, ours.length > 0 ? ours : [NONE]));
  const keptByOthers = tx
    .select({ id: connectionLogins.connectionId })
    .from(connectionLogins)
    .where(inArray(connectionLogins.loginId, theirs.length > 0 ? theirs : [NONE]));
  const gone = await tx
    .delete(connections)
    .where(
      and(
        eq(connections.provider, "shopify"),
        eq(connections.externalAccountId, shopDomain),
        inArray(connections.id, servedByOurs),
        notInArray(connections.id, keptByOthers),
      ),
    )
    .returning({ id: connections.id });
  // A connection to the store with no login at all: nothing says where its data came from.
  const loose = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        eq(connections.provider, "shopify"),
        eq(connections.externalAccountId, shopDomain),
        notInArray(
          connections.id,
          tx.select({ id: connectionLogins.connectionId }).from(connectionLogins),
        ),
      ),
    );
  if (ours.length > 0) await tx.delete(logins).where(inArray(logins.id, ours));
  return {
    connections: gone.length,
    logins: ours.length,
    unreadable,
    unclear,
    loose: loose.length,
  };
}
