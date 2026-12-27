// Shopify's shop/redact: 48 hours after a store uninstalls the app, Shopify asks for the data the
// app got from it to be erased. Three steps for each workspace: read the store's logins (in a
// transaction), judge them (outside one: it asks Shopify), then erase (in a transaction). RLS keeps
// each transaction to its workspace.
import { and, eq, inArray, isNotNull, isNull, notInArray, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { connectionLogins, connections, loginCredentials, logins } from "./schema/connections.ts";
import { shopifyRedactions, type ShopRedactionOutcome } from "./schema/shopify-redactions.ts";
import { credentialsContext, lockLoginCredentials } from "./secrets/credentials.ts";
import type { Vault } from "./secrets/vault.ts";
import { recordAudit } from "./audit.ts";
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
   * one granted to a different app, one made after the uninstall, or one whose token Shopify
   * didn't plainly refuse (the store came back, or it couldn't say). A login that records no app
   * (saved before apps were recorded) is judged like this app's: erased only once Shopify refuses
   * its token, when the grant behind it is gone whichever app it was.
   */
  unclear: number;
  /** Connections to the store with no login, so no telling which app loaded them. Left alone. */
  loose: number;
  /** Logins judged ours whose credentials changed before erasing (signed in again): left alone. */
  changed: number;
  /**
   * Connections one of our erased logins served alongside another login: they stay, with the data
   * both loaded, since the other login still reaches the store. Reported for a person to check.
   */
  shared: number;
}

/** One of the store's Shopify logins, opened; credentials null when they wouldn't open. */
export interface ShopLogin {
  id: string;
  createdAt: Date;
  credentials: {
    shop?: unknown;
    clientId?: unknown;
    clientSecret?: unknown;
    refreshToken?: unknown;
  } | null;
  /** The sealed credentials as read: erasing checks they haven't changed since. */
  sealed: string;
}

/** Step one, in a transaction: the workspace's Shopify logins for the store, opened. */
export async function shopifyLoginsFor(
  tx: ScopedTx,
  vault: Vault,
  shopDomain: string,
): Promise<ShopLogin[]> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  const shopify = await tx
    .select({ id: logins.id, createdAt: logins.createdAt, sealed: loginCredentials.sealed })
    .from(logins)
    // Left: a login with no credentials row can't be read either, but may still serve the store.
    .leftJoin(
      loginCredentials,
      and(
        eq(loginCredentials.workspaceId, logins.workspaceId),
        eq(loginCredentials.loginId, logins.id),
      ),
    )
    .where(eq(logins.provider, "shopify"));
  // The logins serving a connection to the store: the only way to place one that won't open.
  const serving = new Set(
    (
      await tx
        .select({ id: connectionLogins.loginId })
        .from(connectionLogins)
        .innerJoin(connections, eq(connections.id, connectionLogins.connectionId))
        .where(
          and(eq(connections.provider, "shopify"), eq(connections.externalAccountId, shopDomain)),
        )
    ).map((r) => r.id),
  );
  const found: ShopLogin[] = [];
  for (const login of shopify) {
    const base = { id: login.id, createdAt: login.createdAt, sealed: login.sealed ?? "" };
    let credentials: ShopLogin["credentials"];
    try {
      if (login.sealed === null) throw new Error("no credentials");
      const opened = await vault.decrypt(tx, login.sealed, credentialsContext(login.id));
      credentials = (JSON.parse(opened.reveal()) ?? {}) as NonNullable<ShopLogin["credentials"]>;
    } catch {
      // Can't tell whose it is: kept, with what it serves, and reported if it serves this store.
      if (serving.has(login.id)) found.push({ ...base, credentials: null });
      continue;
    }
    if (credentials.shop === shopDomain) found.push({ ...base, credentials });
  }
  return found;
}

/** A Dev Dashboard app's client ID and secret, pasted: its own secret, and no refresh token. */
function pastedApp(c: NonNullable<ShopLogin["credentials"]>): boolean {
  return c.clientSecret !== undefined && c.refreshToken === undefined;
}

/**
 * Step two, outside any transaction: which logins are this app's to erase. Only one that records
 * `app.clientId` (or no app, as sign-in saved before apps were recorded), was made before the
 * uninstall, and whose grant Shopify says is gone. A pasted login (the store's own custom app) is
 * someone else's; anything else can't be judged, and stays.
 */
export async function judgeShopifyLogins(
  found: readonly ShopLogin[],
  app: {
    /** The app the store uninstalled: the one whose secret signed the request. */
    clientId: string;
    /** No later than the uninstall: logins made after it are the store's new consent. */
    uninstalledBy: Date;
    /**
     * Asks Shopify whether a login's token still works. Only "revoked" is erased: a live token
     * means the store is installed (again), so the login is its consent, whatever the request says.
     */
    grant: (credentials: unknown, loginId: string) => Promise<"revoked" | "live" | "unknown">;
  },
): Promise<{ ours: ShopLogin[]; unreadable: number; unclear: number }> {
  const ours: ShopLogin[] = [];
  let unreadable = 0;
  let unclear = 0;
  for (const login of found) {
    if (login.credentials === null) {
      unreadable += 1;
    } else if (
      login.credentials.clientId === PASTED_SHOPIFY_APP ||
      (pastedApp(login.credentials) && login.credentials.clientId !== app.clientId)
    ) {
      // The store's own custom app, or another app's pasted client ID and secret: kept, and not
      // reported. The same app's paste is judged below, like a sign-in through it.
    } else if (
      (login.credentials.clientId === app.clientId || login.credentials.clientId === undefined) &&
      login.createdAt <= app.uninstalledBy &&
      (await app.grant(login.credentials, login.id)) === "revoked"
    ) {
      ours.push(login);
    } else {
      unclear += 1;
    }
  }
  return { ours, unreadable, unclear };
}

/**
 * Step three, in a transaction: erases the logins judged ours, with their sealed credentials, and
 * the store's connections only they serve, which take all their data with them (raw, wh and agg
 * rows, sync state and effort links cascade). A connection another login also serves stays, with
 * its data, and only loses ours: it's counted (shared) for a person to check. A connection to the
 * store with no login at all is counted (loose), not erased.
 */
export async function eraseShopifyLogins(
  tx: ScopedTx,
  shopDomain: string,
  judged: readonly ShopLogin[],
): Promise<{
  connections: number;
  logins: number;
  loose: number;
  shared: number;
  changed: number;
}> {
  if (!SHOP_DOMAIN.test(shopDomain)) throw new Error("not a myshopify.com domain");
  // Only logins unchanged since they were judged: one signed in again meanwhile holds a new grant.
  // The credentials lock keeps a sign-in or refresh from landing between this check and the delete.
  const ours: string[] = [];
  for (const login of judged) {
    const [row] = await tx
      .select({ workspaceId: loginCredentials.workspaceId, sealed: loginCredentials.sealed })
      .from(loginCredentials)
      .where(eq(loginCredentials.loginId, login.id));
    if (!row) continue;
    await lockLoginCredentials(tx, row.workspaceId, login.id);
    const [now] = await tx
      .select({ sealed: loginCredentials.sealed })
      .from(loginCredentials)
      .where(eq(loginCredentials.loginId, login.id));
    if (now?.sealed === login.sealed) ours.push(login.id);
  }
  const changed = judged.length - ours.length;
  const mine = ours.length > 0 ? ours : [NONE];
  const ofStore = and(
    eq(connections.provider, "shopify"),
    eq(connections.externalAccountId, shopDomain),
  );
  const servedByOurs = tx
    .select({ id: connectionLogins.connectionId })
    .from(connectionLogins)
    .where(inArray(connectionLogins.loginId, mine));
  // Any other login, judged or not (even one made since the judging), keeps a connection.
  const servedByOthers = tx
    .select({ id: connectionLogins.connectionId })
    .from(connectionLogins)
    .where(notInArray(connectionLogins.loginId, mine));
  const gone = await tx
    .delete(connections)
    .where(
      and(
        ofStore,
        or(
          and(inArray(connections.id, servedByOurs), notInArray(connections.id, servedByOthers)),
          // A removed connection to the store whose purge hasn't finished: a person already chose
          // to delete it, and its data may hold the store's customers. It goes now, all at once.
          isNotNull(connections.removedAt),
        ),
      ),
    )
    .returning({
      id: connections.id,
      label: connections.name,
      removedAt: connections.removedAt,
    });
  // One already removed was logged when a person removed it.
  const erasedNow = gone.filter((c) => c.removedAt === null);
  await recordAudit(
    tx,
    "connection.removed",
    erasedNow.map(({ id, label }) => ({ type: "connection", id, label })),
    "shop_erased",
  );
  // Counted before our logins (and their links) go.
  const shared = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(ofStore, inArray(connections.id, servedByOurs), inArray(connections.id, servedByOthers)),
    );
  const erased =
    ours.length > 0
      ? await tx
          .delete(logins)
          .where(and(eq(logins.provider, "shopify"), inArray(logins.id, mine)))
          .returning({ id: logins.id, label: logins.label })
      : [];
  const erasedLogins = erased.map((l) => ({ type: "login", ...l }));
  await recordAudit(tx, "login.removed", erasedLogins, "shop_erased");
  const loose = await tx
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        ofStore,
        // A removed connection has no logins either, but its purge is already deleting it.
        isNull(connections.removedAt),
        notInArray(
          connections.id,
          tx.select({ id: connectionLogins.connectionId }).from(connectionLogins),
        ),
      ),
    );
  return {
    connections: gone.length,
    logins: erased.length,
    loose: loose.length,
    shared: shared.length,
    changed,
  };
}

export interface ShopRedactionRequest {
  id: string;
  clientId: string;
  shop: string;
  uninstalledBy: Date;
  receivedAt: Date;
  doneAt: Date | null;
}

/**
 * Records a shop/redact request before Backcast answers Shopify, so it survives a restart. A retry
 * of the same request (same app, store and trigger time) finds the row already there. Returns its
 * id. Run inside withWorkspace, for the workspace whose app received it.
 */
export async function recordShopRedaction(
  tx: ScopedTx,
  workspaceId: string,
  request: { clientId: string; shop: string; uninstalledBy: Date },
): Promise<string> {
  const [made] = await tx
    .insert(shopifyRedactions)
    .values({ workspaceId, id: randomUUID(), ...request })
    .onConflictDoNothing({
      target: [
        shopifyRedactions.workspaceId,
        shopifyRedactions.clientId,
        shopifyRedactions.shop,
        shopifyRedactions.uninstalledBy,
      ],
    })
    .returning({ id: shopifyRedactions.id });
  if (made) return made.id;
  const [found] = await tx
    .select({ id: shopifyRedactions.id })
    .from(shopifyRedactions)
    .where(
      and(
        eq(shopifyRedactions.clientId, request.clientId),
        eq(shopifyRedactions.shop, request.shop),
        eq(shopifyRedactions.uninstalledBy, request.uninstalledBy),
      ),
    );
  if (!found) throw new Error("recordShopRedaction: the request wasn't written");
  return found.id;
}

/** A recorded request, or null when this workspace has none with that id. */
export async function shopRedaction(
  tx: ScopedTx,
  id: string,
): Promise<ShopRedactionRequest | null> {
  const [row] = await tx
    .select({
      id: shopifyRedactions.id,
      clientId: shopifyRedactions.clientId,
      shop: shopifyRedactions.shop,
      uninstalledBy: shopifyRedactions.uninstalledBy,
      receivedAt: shopifyRedactions.receivedAt,
      doneAt: shopifyRedactions.doneAt,
    })
    .from(shopifyRedactions)
    .where(eq(shopifyRedactions.id, id));
  return row ?? null;
}

/** Marks a request carried out: everything erased, or something kept for a person to review. */
export async function finishShopRedaction(
  tx: ScopedTx,
  id: string,
  outcome: ShopRedactionOutcome,
  at: Date = new Date(),
): Promise<void> {
  await tx
    .update(shopifyRedactions)
    .set({ doneAt: at, outcome })
    .where(and(eq(shopifyRedactions.id, id), isNull(shopifyRedactions.doneAt)));
}
