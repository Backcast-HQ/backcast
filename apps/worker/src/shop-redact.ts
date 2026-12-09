// Carries out Shopify shop/redact requests the webhook recorded (migration 0023). The webhook
// answers Shopify once the request is saved; this job does the erase, retried with backoff, and a
// sweep sends the job again for any request still not done, so a crash or a lost send only delays
// it. Running a request again is safe: each step only erases what's still there.
import {
  createShopRedactQueue,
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
import { connector as shopify } from "@backcast/connector-shopify";
import type { PgBoss } from "pg-boss";

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
};

export type Grant = (credentials: unknown) => Promise<"revoked" | "live" | "unknown">;

export interface ShopRedactDeps {
  db: Connection;
  vault: Vault;
  system: Pick<SystemDatabase, "pendingShopRedactions">;
  log: Log;
  /** Asks Shopify whether a login's token still works; shopifyGrant unless a test replaces it. */
  grant?: Grant;
}

/**
 * Whether a Shopify login's token still works, asked of the shop itself. "revoked" only when the
 * shop answers 401, which is what an uninstall leaves behind; "live" when it answers with the
 * shop; "unknown" for anything else (403, 404, a frozen or closed store, an outage, no network),
 * left for a person. An expiring token is never refreshed here, since that would spend the store's
 * refresh token: it's "unknown" unless its access token still answers.
 */
export async function shopifyGrant(
  credentials: unknown,
  http: (request: Request) => Promise<Response> = (r) => fetch(r),
): Promise<"revoked" | "live" | "unknown"> {
  const parsed = shopify.credentialsSchema.safeParse(credentials);
  if (!parsed.success || !shopify.listAccounts) return "unknown";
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
    // An expiring access token that has lapsed also answers 401, so it can't prove a revocation.
    if (status === 401 && parsed.data.refreshToken === undefined) return "revoked";
    return "unknown";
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
  const grant = deps.grant ?? ((credentials: unknown) => shopifyGrant(credentials));
  // Only the workspace whose app received the request: it alone holds the secret that signed it.
  // A failure throws, and the job is tried again.
  const found = await db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    shopifyLoginsFor(tx, vault, shop),
  );
  // Outside any transaction: this asks Shopify about each candidate login. The erase step runs even
  // with none, to count connections to the store that have no login.
  const judged = await judgeShopifyLogins(found, { clientId, uninstalledBy, grant });
  const done = await db.tenant.withWorkspace(ids.workspaceId, (tx) =>
    eraseShopifyLogins(tx, shop, judged.ours),
  );
  const totals = { ...done, unreadable: judged.unreadable, unclear: judged.unclear };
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
/** Shopify allows 30 days to complete a redaction. */
const SWEEP_WINDOW_MS = 30 * 86_400_000;
/** Past this, a request still not done is logged at error level on every sweep. */
const OVERDUE_MS = 86_400_000;

/** Sends the job again for each request not yet done. Returns how many were sent. */
export async function sweepShopRedactions(
  deps: Pick<ShopRedactDeps, "system" | "log"> & {
    send: (ids: { workspaceId: string; redactionId: string }) => Promise<unknown>;
    now?: () => Date;
  },
): Promise<number> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const pending = await deps.system.pendingShopRedactions(
    new Date(now - SWEEP_WINDOW_MS),
    new Date(now - SWEEP_AFTER_MS),
  );
  for (const p of pending) {
    await deps.send({ workspaceId: p.workspaceId, redactionId: p.id });
  }
  const overdue = await deps.system.pendingShopRedactions(
    new Date(now - SWEEP_WINDOW_MS),
    new Date(now - OVERDUE_MS),
  );
  if (overdue.length > 0) {
    deps.log.error("shopify shop/redact requests over a day old are still not done", {
      redactions: overdue.map((p) => p.id),
    });
  }
  return pending.length;
}

/** Registers the job and its sweep. */
export async function startShopRedactions(deps: ShopRedactDeps & { boss: PgBoss }): Promise<void> {
  const { boss } = deps;
  await createShopRedactQueue(boss);
  await boss.createQueue(jobs.shopifyRedactSweep.name, {
    policy: "exclusive",
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
  });
  await workJob(boss, jobs.shopifyRedact, async (ids) => {
    await carryOutShopRedaction(deps, ids);
  });
  await workJob(boss, jobs.shopifyRedactSweep, async () => {
    await sweepShopRedactions({
      ...deps,
      send: (ids) => sendShopRedaction(boss, ids),
    });
  });
  await boss.schedule(jobs.shopifyRedactSweep.name, SHOP_REDACT_SWEEP_CRON);
}
