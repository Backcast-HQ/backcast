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
  /** Shopify logins for the store that record no app: saved before the app was recorded, either
   * signed in or pasted, which can't be told apart. Left alone, with every connection they serve. */
  unmarked: number;
}

/**
 * Erases what Backcast's Shopify app got from one store in this workspace. A pasted login (the
 * store's own custom app) is someone else's, and one that records no app or won't open can't be
 * judged: those stay, with what they serve. Everything else for the store goes:
 *
 * - the Shopify logins for the store, connected or not, with their sealed credentials;
 * - the store's connections, which take all their data with them (raw, wh and agg rows, sync
 *   state and effort links cascade), including any with no login left.
 *
 * A connection a pasted login serves isn't this app's data, and stays, even when one of our logins
 * served it too: it only loses that login.
 */
export async function redactShopifyShop(
  tx: ScopedTx,
  vault: Vault,
  shopDomain: string,
): Promise<ShopRedaction> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  const shopify = await tx
    .select({ id: logins.id, sealed: loginCredentials.sealed })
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
  let unmarked = 0;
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
    // Pasted: the store's own app, kept. Any client id: Backcast's sign-in, this app or an
    // earlier one, erased.
    if (typeof c.clientId !== "string") {
      // Saved before the app was recorded: this app's sign-in or a pasted custom-app token, and
      // nothing tells which. Kept, with what it serves, and reported for a person to decide.
      unmarked += 1;
      theirs.push(login.id);
    } else if (c.clientId === PASTED_SHOPIFY_APP) theirs.push(login.id);
    else ours.push(login.id);
  }

  // Every connection to the store, unless another app's login (or one that wouldn't open) serves
  // it: those stay, and only lose our logins (their links go with them). One with no login goes.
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
        notInArray(connections.id, keptByOthers),
      ),
    )
    .returning({ id: connections.id });
  if (ours.length > 0) await tx.delete(logins).where(inArray(logins.id, ours));
  return { connections: gone.length, logins: ours.length, unreadable, unmarked };
}
