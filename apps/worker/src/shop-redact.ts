// Carries out Shopify shop/redact requests the webhook recorded (migration 0023). The webhook
// answers Shopify once the request is saved; this job does the erase, retried with backoff, and a
// sweep sends the job again for any request still not done, so a crash or a lost send only delays
// it. Running a request again is safe: each step only erases what's still there.
import {
  type AuditGate,
  createShopRedactQueue,
  credentialStore,
  eraseShopifyLogins,
  finishShopRedaction,
  jobs,
  judgeShopifyLogins,
  sendShopRedaction,
  shopifyLoginsFor,
  shopRedaction,
  workJob,
  type Connection,
  type SystemDatabase,
  type Vault,
} from "@backcast/db";
import {
  connector as shopify,
  ShopifyClientCredentialsError,
  ShopifyGrantGoneError,
} from "@backcast/connector-shopify";
import { freshCredentials } from "@backcast/connectors-sdk";
import { connectorHttp } from "./http.ts";
import type { PgBoss } from "pg-boss";

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
};

export type Grant = (
  credentials: unknown,
  loginId: string,
) => Promise<"revoked" | "live" | "unknown">;

export interface ShopRedactDeps {
  db: Connection;
  vault: Vault;
  /** Only the sweep needs it; without it, requests still run when the web app queues them. */
  system?: Pick<SystemDatabase, "pendingShopRedactions"> | undefined;
  log: Log;
  /** Asks Shopify whether a login's token still works; shopifyGrant unless a test replaces it. */
  grant?: Grant;
  /** Calls to Shopify; fetch unless a test replays them. */
  http?: (request: Request) => Promise<Response>;
  now?: () => Date;
  /** What the erasure is logged as, where a host keeps an audit log (AuditGate.system). */
  audit?: AuditGate["system"];
}

/**
 * Whether a Shopify login's token still works, asked of the shop itself. "revoked" only when the
 * shop answers 401 to a token that hasn't expired, which is what an uninstall leaves behind, or
 * refuses an expiring token's refresh token (an uninstall revokes it too); "live" when it answers
 * with the shop; "unknown" for anything else (403, 404, a frozen or closed store, an outage, no
 * network, an expiring token with no `fresh` to refresh it), left for a person. An expiring token
 * is refreshed only through `fresh`, which holds the login's lock and saves the rotated refresh
 * token before it's used, so asking never strands a store that's still installed.
 */
export async function shopifyGrant(
  credentials: unknown,
  http: (request: Request) => Promise<Response> = connectorHttp,
  fresh?: () => Promise<unknown>,
): Promise<"revoked" | "live" | "unknown"> {
  let parsed = shopify.credentialsSchema.safeParse(credentials);
  if (!parsed.success || !shopify.listAccounts) return "unknown";
  // An expiring offline token, or a pasted app's 24-hour client-credentials token: either may have
  // lapsed, so a 401 proves nothing until it's fresh.
  const pasted = parsed.data.refreshToken === undefined;
  const expiring = !pasted || parsed.data.clientSecret !== undefined;
  if (expiring) {
    if (!fresh) return "unknown";
    try {
      parsed = shopify.credentialsSchema.safeParse(await fresh());
    } catch (error) {
      // Only Shopify's own refusal proves the grant is gone: no app secret to refresh with, or an
      // outage, says nothing about the store. A pasted app's client credentials are only asked
      // about when it's the very app the store uninstalled, so a refused grant means just that.
      if (error instanceof ShopifyGrantGoneError) return "revoked";
      return pasted && error instanceof ShopifyClientCredentialsError ? "revoked" : "unknown";
    }
    if (!parsed.success) return "unknown";
  }
  // Only the shop's own answer counts: kept to tell a plain 401 from every other refusal.
  let status: number | undefined;
  const watched = async (request: Request) => {
    const res = await http(request);
    status = res.status;
    return res;
  };
  try {
    await shopify.listAccounts({
      credentials: parsed.data,
      http: watched,
      log: () => {},
      signal: AbortSignal.timeout(15_000),
      reportUsage: () => {},
    });
    return "live";
  } catch {
    // A token that never expires, or an expiring one just checked fresh: a 401 is a revocation.
    if (status === 401) return "revoked";
    return "unknown";
  }
}

/** How long a request keeps being tried again when Shopify can't answer for a login. */
const RETRY_UNANSWERED_MS = 86_400_000;

/** Shopify couldn't say whether some logins were revoked: the job is tried again later. */
export class ShopifyUnansweredError extends Error {
  override readonly name = "ShopifyUnansweredError";
  constructor(redactionId: string) {
    super(`shop/redact ${redactionId}: Shopify didn't answer for some logins`);
  }
}

export type ShopRedactResult = "erased" | "review" | "missing" | "done";

/**
 * Carries out one recorded request: in its workspace, erases the store's logins granted to the
 * request's app before the uninstall that Shopify confirms are revoked, with the connections only
 * they serve. Throws on a failure, so the job retries; marks the request done otherwise, as
 * "review" when something was kept for a person.
 */
export async function carryOutShopRedaction(
  deps: ShopRedactDeps,
  ids: { workspaceId: string; redactionId: string },
): Promise<ShopRedactResult> {
  const { db, vault, log } = deps;
  const request = await db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    shopRedaction(tx, ids.redactionId),
  );
  if (!request) {
    log.warn("shopify shop/redact: no such request", ids);
    return "missing";
  }
  if (request.doneAt) return "done";
  const { shop, clientId, uninstalledBy } = request;
  const store = credentialStore(db, vault, ids.workspaceId);
  const http = deps.http ?? connectorHttp;
  const ask: Grant =
    deps.grant ??
    ((credentials, loginId) =>
      shopifyGrant(credentials, http, () =>
        freshCredentials(
          shopify,
          store,
          { loginId, http, log: () => {}, signal: AbortSignal.timeout(15_000) },
          { now: (deps.now?.() ?? new Date()).toISOString() },
        ),
      ));
  // Counted so a Shopify outage is tried again rather than left for a person.
  let unanswered = 0;
  const grant: Grant = async (credentials, loginId) => {
    const answer = await ask(credentials, loginId);
    if (answer === "unknown") unanswered += 1;
    return answer;
  };
  // Only the workspace whose app received the request: it alone holds the secret that signed it.
  // A failure throws, and the job is tried again.
  const found = await db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    shopifyLoginsFor(tx, vault, shop),
  );
  // Outside any transaction: this asks Shopify about each candidate login. The erase step runs even
  // with none, to count connections to the store that have no login.
  const judged = await judgeShopifyLogins(found, { clientId, uninstalledBy, grant });
  const audit = await deps.audit?.(ids.workspaceId);
  const done = await db.tenant.withWorkspace(
    ids.workspaceId,
    (tx) => eraseShopifyLogins(tx, shop, judged.ours),
    { audit },
  );
  const totals = { ...done, unreadable: judged.unreadable, unclear: judged.unclear };
  // Shopify couldn't say whether a token is revoked (an outage, a timeout): within the first day,
  // try again later rather than leave it for a person. What was erased stays erased.
  const age = (deps.now?.() ?? new Date()).getTime() - request.receivedAt.getTime();
  // Only with the sweep (the system role) can it be tried again for a whole day; without it, the
  // job's own few retries would run out and leave the request open, so it goes to review now.
  if (unanswered > 0 && deps.system && age < RETRY_UNANSWERED_MS) {
    log.warn("shopify shop/redact: Shopify didn't answer for some logins; trying again later", {
      shop,
      redactionId: ids.redactionId,
      unanswered,
    });
    throw new ShopifyUnansweredError(ids.redactionId);
  }
  // Everything counted but not erased: any of it means a person must look.
  const kept = totals.unreadable + totals.unclear + done.loose + done.shared + done.changed;
  const outcome = kept > 0 ? "review" : "erased";
  await db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    finishShopRedaction(tx, ids.redactionId, outcome),
  );
  if (outcome === "review") {
    // Logins that wouldn't open or couldn't be judged may hold this store's token and data from
    // this app: someone must look, and delete them if they came from signing in before.
    log.error("shopify shop/redact incomplete: check this store's logins by hand", {
      shop,
      redactionId: ids.redactionId,
      ...totals,
    });
  } else {
    log.info("shopify shop/redact: store data erased", {
      shop,
      redactionId: ids.redactionId,
      ...totals,
    });
  }
  return outcome;
}

/** Every fifteen minutes. */
export const SHOP_REDACT_SWEEP_CRON = "*/15 * * * *";
/** A request this recent may still have its first job queued or running. */
const SWEEP_AFTER_MS = 10 * 60_000;
/** Every request not done is sent again, however old: Shopify allows 30 days, but late beats never. */
const SINCE_EVER = new Date(0);
/** Past this, a request still not done is logged at error level on every sweep. */
const OVERDUE_MS = 86_400_000;

/** Sends the job again for each request not yet done. Returns how many were sent. */
export async function sweepShopRedactions(
  deps: Pick<ShopRedactDeps, "log"> & {
    system: Pick<SystemDatabase, "pendingShopRedactions">;
    send: (ids: { workspaceId: string; redactionId: string }) => Promise<unknown>;
    now?: () => Date;
  },
): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const pending = await deps.system.pendingShopRedactions(
    SINCE_EVER,
    new Date(now - SWEEP_AFTER_MS),
  );
  for (const p of pending) {
    await deps.send({ workspaceId: p.workspaceId, redactionId: p.id });
  }
  const overdue = pending.filter((p) => p.receivedAt.getTime() < now - OVERDUE_MS);
  if (overdue.length > 0) {
    deps.log.error("shopify shop/redact requests over a day old are still not done", {
      redactions: overdue.map((p) => p.id),
    });
  }
  return pending.length;
}

/** Registers the job and its sweep. */
export async function startShopRedactions(deps: ShopRedactDeps & { boss: PgBoss }): Promise<void> {
  const { boss, system } = deps;
  await createShopRedactQueue(boss);
  await workJob(boss, jobs.shopifyRedact, async (ids) => {
    await carryOutShopRedaction(deps, ids);
  });
  if (!system) {
    deps.log.warn("Shopify shop/redact requests aren't swept: DATABASE_SYSTEM_URL is not set");
    return;
  }
  await boss.createQueue(jobs.shopifyRedactSweep.name, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
  });
  await workJob(boss, jobs.shopifyRedactSweep, async () => {
    await sweepShopRedactions({ ...deps, system, send: (ids) => sendShopRedaction(boss, ids) });
  });
  await boss.schedule(jobs.shopifyRedactSweep.name, SHOP_REDACT_SWEEP_CRON);
}
