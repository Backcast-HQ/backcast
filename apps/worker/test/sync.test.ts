// A connection's sync end to end: credentials refreshed under the login's lock, every stream
// through runSync into raw and on into wh, and the outcome in sync_state, including the failures a
// stream records rather than throws. Failures of a login or its link land there, and the next login
// carries on (ADR 0010).
import { randomBytes, randomUUID } from "node:crypto";
import {
  AccessDeniedError,
  addDays,
  ContractViolationError,
  dayIn,
  defineConnector,
  defineStream,
  QuotaExhaustedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorDefinition,
  type DateWindow,
  type PickedReadRequest,
  type PickedRow,
} from "@backcast/connectors-sdk";
import { createLogger } from "@backcast/core";
import {
  brands,
  connect,
  connectionFieldPicks,
  connectionLogins,
  connections,
  credentialStore,
  envMasterKeyring,
  linkLogin,
  logins,
  MissingCredentialsError,
  pickedDaily,
  putCredentials,
  rawLiveIdListings,
  rawRecords,
  saveLogin,
  syncState,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { generateDemo } from "@backcast/demo";
import { mappings } from "@backcast/warehouse";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  madeComplete,
  loginQuotaWait,
  noLoginLeftCode,
  syncConnection,
  syncErrorCode,
  type SyncDeps,
} from "../src/sync.ts";

const TZ = "America/New_York";
const NOW = "2026-12-01T15:00:00.000Z";
const data = generateDemo();
const inWindow = (w: DateWindow) => (r: { date: string }) => r.date >= w.from && r.date <= w.to;

let failWith: Error | null = null;
/** Called as the Google stream starts a read. */
let onRead: (() => void) | null = null;
let rejectToken: string | null = null;
/** Reads with this token fail with this error: one login's trouble, not another's. */
const failFor = new Map<string, Error>();
/** Refreshing this token gets a response the connector can't use. */
let brokenRefreshOf: string | null = null;
const tokensSeen: string[] = [];
/** A customer id, as the Google stream pseudonymizes it on each read (ADR 0034). */
const CUSTOMER = "gid://shopify/Customer/6543210987654";
const pseudonymsSeen: string[] = [];
/** Every window the Google stream was asked for. */
const windowsRead: DateWindow[] = [];
let refreshes = 0;
let refreshFailsWith: Error | null = null;

const common = {
  name: "Test",
  sdkVersion: 1 as const,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://example.com/versions" },
  configSchema: z.object({ account: z.string() }),
  credentialsSchema: z.object({ token: z.string() }),
  rateLimit: { concurrency: 1 },
  check: () => Promise.resolve({ ok: true as const }),
};

const google = defineConnector({
  ...common,
  id: "google-ads",
  refresh: (ctx) => {
    refreshes++;
    const { token } = ctx.credentials as { token: string };
    if (refreshFailsWith) return Promise.reject(refreshFailsWith);
    if (token === brokenRefreshOf) return Promise.reject(new PermanentError("bad token response"));
    // The backup login refreshes to a token of its own.
    const next = token.startsWith("backup") ? "backup-fresh" : "fresh";
    return Promise.resolve({ credentials: { token: next }, expiresAt: "2027-01-01T00:00:00Z" });
  },
  streams: [
    defineStream({
      name: "campaign_performance_daily",
      grain: "day",
      timeZone: "account",
      rowSchema: mappings.campaignPerformanceDaily,
      key: ["campaignId"],
      read: (ctx, { window }) => {
        const { token } = ctx.credentials as { token: string };
        tokensSeen.push(token);
        windowsRead.push(window);
        const pseudonym = ctx.pseudonymize(CUSTOMER);
        pseudonymsSeen.push(pseudonym);
        ctx.log("pseudonymized a customer", { customer: pseudonym });
        onRead?.();
        if (failWith) return Promise.reject(failWith);
        const own = failFor.get(token);
        if (own) return Promise.reject(own);
        if (token === rejectToken) return Promise.reject(new ReauthRequiredError("401"));
        const rows = data.streams["google-ads/campaign_performance_daily"].filter(inWindow(window));
        return Promise.resolve({ rows, cursor: null });
      },
    }),
  ],
});

// The shopify orders stream's live ids (ADR 0041): every order the read lands, unless a test
// sets what the platform lists.
let liveList: (() => AsyncIterable<string>) | null = null;
async function* everyOrder() {
  for (const o of data.streams["shopify/orders"]) yield o.orderId;
}

const shopify = defineConnector({
  ...common,
  id: "shopify",
  streams: [
    defineStream({
      name: "orders",
      grain: "record",
      timeZone: "account",
      timestampColumn: "processedAt",
      restateBy: "orderId",
      rowSchema: mappings.orderRow,
      key: ["orderId"],
      read: (_ctx, { window }) =>
        Promise.resolve({
          rows: data.streams["shopify/orders"].filter(inWindow(window)),
          cursor: null,
        }),
      liveIds: { everyHours: 168, list: () => (liveList ?? everyOrder)() },
    }),
  ],
});

// No wh mapping for this provider. Its first stream lands a group key the raw table refuses.
const csvRow = z.object({ date: z.iso.date(), at: z.iso.datetime(), group: z.string() });
const csv = defineConnector({
  ...common,
  id: "csv",
  streams: ["refused", "accepted"].map((name) =>
    defineStream({
      name,
      grain: "record",
      timeZone: "account",
      timestampColumn: "at",
      restateBy: "group",
      rowSchema: csvRow,
      key: ["group"],
      read: () =>
        Promise.resolve({
          rows: [
            {
              date: "2026-11-30",
              at: "2026-11-30T17:00:00Z",
              group: name === "refused" ? "x".repeat(1500) : "g1",
            },
          ],
          cursor: null,
        }),
    }),
  ),
});

const A = randomUUID();
const B = randomUUID();
const ids = {
  google: randomUUID(),
  shopify: randomUUID(),
  disabled: randomUUID(),
  noCredentials: randomUUID(),
  unknown: randomUUID(),
  csv: randomUUID(),
  // Reached by the google login first, then a backup login.
  fallback: randomUUID(),
  noLogin: randomUUID(),
};
// Logins by name, set in beforeAll.
const login: Record<"google" | "backup" | "shopify" | "csv" | "empty", string> = {
  google: "",
  backup: "",
  shopify: "",
  csv: "",
  empty: randomUUID(),
};
const BACKUP = { credentials: { token: "backup" }, expiresAt: "2027-06-01T00:00:00Z" };

describe("madeComplete", () => {
  const w = (from: string, to: string): DateWindow => ({ from, to });
  const day = { grain: "day", reportingLagDays: 0 } as const;
  const today = "2026-12-01";

  it("moves to the day before today, less the lag, once every day since was read", () => {
    expect(madeComplete(day, today, "2026-11-20", [w("2026-11-02", "2026-12-01")])).toBe(
      "2026-11-30",
    );
    const lagged = { grain: "day", reportingLagDays: 3 } as const;
    expect(madeComplete(lagged, today, "2026-11-20", [w("2026-11-21", "2026-11-28")])).toBe(
      "2026-11-27",
    );
    // Windows read in pieces, out of order, still cover the days.
    expect(
      madeComplete(day, today, "2026-11-20", [
        w("2026-11-26", "2026-12-01"),
        w("2026-11-21", "2026-11-25"),
      ]),
    ).toBe("2026-11-30");
    // The first clean run counts from wherever its reads start.
    expect(madeComplete(day, today, null, [w("2026-11-02", "2026-12-01")])).toBe("2026-11-30");
  });

  it("stays put when the run skipped days after the last complete one", () => {
    // Down for longer than the restatement window: 09-01 to 11-01 were never read.
    expect(madeComplete(day, today, "2026-09-01", [w("2026-11-02", "2026-12-01")])).toBeUndefined();
    // Pieces with a gap between them.
    expect(
      madeComplete(day, today, "2026-11-20", [
        w("2026-11-21", "2026-11-24"),
        w("2026-11-26", "2026-12-01"),
      ]),
    ).toBeUndefined();
  });

  it("stays put after a backfill of older windows, or when nothing was read", () => {
    expect(madeComplete(day, today, null, [w("2025-01-01", "2025-01-31")])).toBeUndefined();
    expect(madeComplete(day, today, "2026-11-29", [w("2025-01-01", "2025-01-31")])).toBeUndefined();
    expect(madeComplete(day, today, "2026-11-29", [])).toBeUndefined();
  });

  it("never moves back", () => {
    expect(madeComplete(day, today, "2026-11-30", [w("2026-11-02", "2026-12-01")])).toBeUndefined();
    expect(madeComplete(day, today, "2099-01-01", [w("2026-11-02", "2026-12-01")])).toBeUndefined();
  });

  it("applies the lag to record streams too, and leaves snapshots alone", () => {
    const record = { grain: "record", reportingLagDays: 2 } as const;
    expect(madeComplete(record, today, "2026-11-20", [w("2026-11-01", "2026-11-29")])).toBe(
      "2026-11-28",
    );
    const snapshot = { grain: "snapshot", reportingLagDays: 0 } as const;
    expect(madeComplete(snapshot, today, "2026-11-20", [w(today, today)])).toBeUndefined();
  });
});

describe("syncErrorCode", () => {
  it("keeps a fixed code for each kind of failure, never the message", () => {
    expect(syncErrorCode(new ReauthRequiredError("401"))).toBe("no_login");
    expect(syncErrorCode(new AccessDeniedError("403"))).toBe("access_denied");
    expect(syncErrorCode(new RateLimitedError("429"))).toBe("platform_unavailable");
    expect(syncErrorCode(new TransientError("503"))).toBe("platform_unavailable");
    expect(syncErrorCode(new ContractViolationError("bad row"))).toBe("bad_data");
    expect(syncErrorCode(new PermanentError("400"))).toBe("platform_refused");
    expect(syncErrorCode(new Error("boom"))).toBe("unknown");
    // A spent quota is a wait, not a failure.
    expect(syncErrorCode(new QuotaExhaustedError("quota"))).toBeNull();
  });
});

describe("loginQuotaWait", () => {
  const at = "2026-12-01T15:00:00.000Z";
  const quota = (resetsAt?: string) => new QuotaExhaustedError("user limit", resetsAt, "login");
  it("waits for the first login quota to refill, an hour when the platform doesn't say", () => {
    expect(loginQuotaWait([quota("2026-12-01T17:00:00Z"), quota()], at)).toBe(
      "2026-12-01T16:00:00.000Z",
    );
    expect(
      loginQuotaWait([new AccessDeniedError("denied"), quota("2026-12-01T15:20:00Z")], at),
    ).toBe("2026-12-01T15:20:00.000Z");
  });
  it("doesn't wait when a login needs signing in again, or no login spent its own quota", () => {
    expect(loginQuotaWait([quota(), new ReauthRequiredError("revoked")], at)).toBeNull();
    expect(
      loginQuotaWait([quota()], at, [
        { status: "reauth_required", lastError: null, notBefore: null },
      ]),
    ).toBeNull();
    expect(loginQuotaWait([new QuotaExhaustedError("account limit")], at)).toBeNull();
    expect(loginQuotaWait([new AccessDeniedError("denied")], at)).toBeNull();
    expect(loginQuotaWait([], at)).toBeNull();
  });
  it("counts a skipped login still waiting out its own quota", () => {
    const waiting = {
      status: "ok" as const,
      lastError: "QuotaExhaustedError",
      notBefore: "2026-12-01T15:10:00.000Z",
    };
    const refused = {
      status: "ok" as const,
      lastError: "AccessDeniedError",
      notBefore: "2026-12-01T15:05:00.000Z",
    };
    expect(loginQuotaWait([quota("2026-12-01T17:00:00Z")], at, [waiting])).toBe(
      "2026-12-01T15:10:00.000Z",
    );
    expect(loginQuotaWait([new AccessDeniedError("denied")], at, [waiting, refused])).toBe(
      "2026-12-01T15:10:00.000Z",
    );
  });
});

describe("noLoginLeftCode", () => {
  const denied = new AccessDeniedError("403");
  it("says the account lost access when every login was refused for it", () => {
    expect(noLoginLeftCode([denied])).toBe("access_denied");
    expect(noLoginLeftCode([denied, new AccessDeniedError("403 again")])).toBe("access_denied");
  });

  it("asks for a sign-in when any login needs one, or none could be tried", () => {
    expect(noLoginLeftCode([denied, new ReauthRequiredError("401")])).toBe("no_login");
    expect(noLoginLeftCode([new ReauthRequiredError("401"), denied])).toBe("no_login");
    expect(noLoginLeftCode([denied, new MissingCredentialsError("none")])).toBe("no_login");
    // A broken refresh is the login's too.
    expect(noLoginLeftCode([denied, new PermanentError("refresh broke")])).toBe("no_login");
    expect(noLoginLeftCode([])).toBe("no_login");
  });

  it("counts the logins the run skipped, and leaves a login's own quota out of it", () => {
    const dead = { status: "reauth_required" as const, lastError: null };
    const refusedBefore = { status: "ok" as const, lastError: "AccessDeniedError" };
    const brokeBefore = { status: "ok" as const, lastError: "PermanentError" };
    const waitingBefore = { status: "ok" as const, lastError: "QuotaExhaustedError" };
    const quota = new QuotaExhaustedError("user limit", undefined, "login");
    expect(noLoginLeftCode([denied], [dead])).toBe("no_login");
    expect(noLoginLeftCode([denied], [brokeBefore])).toBe("no_login");
    expect(noLoginLeftCode([denied], [refusedBefore])).toBe("access_denied");
    expect(noLoginLeftCode([denied], [waitingBefore])).toBe("access_denied");
    expect(noLoginLeftCode([denied, quota])).toBe("access_denied");
    // Only waiting on quotas: nothing was refused.
    expect(noLoginLeftCode([quota], [waitingBefore])).toBe("no_login");
  });
});

// Each test runs a whole sync against Postgres, which takes longer than 5 seconds under a
// full parallel CI run.
describe.runIf(adminUrl)("syncConnection", { timeout: 30_000 }, () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let deps: SyncDeps;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_sync");
    conn = connect(db.appUrl, { max: 4 });
    const vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    deps = {
      db: conn,
      vault,
      connectors: new Map<string, ConnectorDefinition<unknown, unknown>>([
        ["google-ads", google as ConnectorDefinition<unknown, unknown>],
        ["shopify", shopify as ConnectorDefinition<unknown, unknown>],
        ["csv", csv as ConnectorDefinition<unknown, unknown>],
      ]),
      log: createLogger({ level: "error", write: () => {} }),
      http: () => Promise.reject(new Error("no network in tests")),
      now: () => NOW,
      sleep: () => Promise.resolve(),
    };
    for (const ws of [A, B]) {
      const brandId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: TZ,
          reportingCurrency: "USD",
        });
        if (ws !== A) return;
        const add = (id: string, provider: string, enabled = true) =>
          tx.insert(connections).values({
            workspaceId: A,
            id,
            brandId,
            provider,
            externalAccountId: id,
            name: provider,
            config: { account: "1" },
            accountTimeZone: TZ,
            enabled,
          });
        await add(ids.google, "google-ads");
        await add(ids.shopify, "shopify");
        await add(ids.disabled, "google-ads", false);
        await add(ids.noCredentials, "google-ads");
        await add(ids.unknown, "carrier-pigeon");
        await add(ids.csv, "csv");
        await add(ids.fallback, "google-ads");
        await add(ids.noLogin, "google-ads");
        const save = (provider: string, identityKey: string, token: string) =>
          saveLogin(tx, vault, A, {
            provider,
            label: identityKey,
            identityKey,
            stored: { credentials: { token }, expiresAt: null },
          });
        login.google = await save("google-ads", "google-user", "stale");
        login.backup = await saveLogin(tx, vault, A, {
          provider: "google-ads",
          label: "backup",
          identityKey: "backup-user",
          stored: BACKUP,
        });
        login.shopify = await save("shopify", "shop", "t");
        login.csv = await save("csv", "csv-key", "t");
        // A login whose credentials were never saved.
        await tx.insert(logins).values({
          workspaceId: A,
          id: login.empty,
          provider: "google-ads",
          label: "empty",
          identityKey: "empty-user",
        });
        // The google login serves two connections; the fallback connection has a second login.
        for (const [connectionId, loginId] of [
          [ids.google, login.google],
          [ids.fallback, login.google],
          [ids.fallback, login.backup],
          [ids.shopify, login.shopify],
          [ids.csv, login.csv],
          [ids.disabled, login.google],
          [ids.noCredentials, login.empty],
        ] as const) {
          await linkLogin(tx, A, connectionId, loginId);
        }
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  // Each test starts from a never-synced connection with expired credentials.
  beforeEach(async () => {
    failWith = null;
    liveList = null;
    onRead = null;
    rejectToken = null;
    tokensSeen.length = 0;
    pseudonymsSeen.length = 0;
    windowsRead.length = 0;
    refreshes = 0;
    refreshFailsWith = null;
    failFor.clear();
    brokenRefreshOf = null;
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.delete(syncState);
      await tx.update(logins).set({ status: "ok" });
      await tx
        .update(connectionLogins)
        .set({ failures: 0, notBefore: null, lastError: null, lastOkAt: null });
      await putCredentials(tx, deps.vault, A, login.google, {
        credentials: { token: "stale" },
        expiresAt: "2026-11-01T00:00:00Z",
      });
      await putCredentials(tx, deps.vault, A, login.backup, BACKUP);
    });
  });

  const sync = async (connectionId: string, workspaceId = A) => {
    const outcome = await syncConnection(deps, { workspaceId, connectionId, mode: "incremental" });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    return outcome;
  };

  const stateOf = async (connectionId: string) =>
    conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(syncState).where(eq(syncState.connectionId, connectionId)),
    );
  const statusOf = async (loginId: string) =>
    (
      await conn.tenant.withWorkspace(A, (tx) =>
        tx.select({ status: logins.status }).from(logins).where(eq(logins.id, loginId)),
      )
    )[0]?.status;
  const linkOf = async (connectionId: string, loginId: string) =>
    (
      await conn.tenant.withWorkspace(A, (tx) =>
        tx
          .select()
          .from(connectionLogins)
          .where(
            and(
              eq(connectionLogins.connectionId, connectionId),
              eq(connectionLogins.loginId, loginId),
            ),
          ),
      )
    )[0];

  it("refreshes expired credentials, lands raw, maps wh and records the stream as synced", async () => {
    const outcome = await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "incremental",
    });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    const [stream] = outcome.streams;
    expect(stream).toMatchObject({ stream: "campaign_performance_daily", status: "ok" });
    expect(stream?.rows).toBeGreaterThan(0);
    expect(stream?.whRows).toBeGreaterThan(0);
    expect(refreshes).toBe(1);
    expect(tokensSeen).toEqual(["fresh"]);
    const stored = await credentialStore(conn, deps.vault, A).withLock(
      login.google,
      async (s) => s,
    );
    expect(stored.credentials).toEqual({ token: "fresh" });
    expect((await linkOf(ids.google, login.google))?.lastOkAt?.toISOString()).toBe(NOW);

    const [raw] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(rawRecords)
        .where(and(eq(rawRecords.connectionId, ids.google), eq(rawRecords.runId, outcome.runId))),
    );
    expect(raw?.n).toBe(stream?.rows);
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({ status: "ok", consecutiveFailures: 0 });
    expect(state?.lastSuccessAt?.toISOString()).toBe(NOW);
    expect(state?.completeThrough).toBe(addDays(dayIn(NOW, TZ), -1));
  });

  it("gives the connector its workspace's pseudonymizer, and never its key", async () => {
    const lines: string[] = [];
    const logged = { ...deps, log: createLogger({ level: "debug", write: (l) => lines.push(l) }) };
    const outcome = await syncConnection(logged, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "incremental",
    });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    const [seen] = pseudonymsSeen;
    const inA = await conn.tenant.withWorkspace(A, (tx) => deps.vault.pseudonymizer(tx));
    const inB = await conn.tenant.withWorkspace(B, (tx) => deps.vault.pseudonymizer(tx));
    expect(seen).toBe(inA(CUSTOMER));
    expect(seen).not.toBe(inB(CUSTOMER));
    expect(new Set(pseudonymsSeen).size).toBe(1);
    // The only long hex in the run's logs is the pseudonym the connector chose to log, and nothing
    // in them looks like a raw key.
    const log = lines.join("\n");
    expect(log).toContain(seen);
    expect(new Set(log.match(/[0-9a-f]{40,}/g))).toEqual(new Set([seen]));
    expect(log.replaceAll(seen ?? "", "")).not.toMatch(/[A-Za-z0-9+/_=-]{40,}/);
  });

  it("never moves a stream's complete day back, and a failed run leaves it", async () => {
    const sync = () =>
      syncConnection(deps, { workspaceId: A, connectionId: ids.google, mode: "incremental" });
    await sync();
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .update(syncState)
        .set({ completeThrough: "2099-01-01" })
        .where(eq(syncState.connectionId, ids.google)),
    );
    await sync();
    expect((await stateOf(ids.google))[0]?.completeThrough).toBe("2099-01-01");
    const day = addDays(dayIn(NOW, TZ), -5);
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .update(syncState)
        .set({ completeThrough: day })
        .where(eq(syncState.connectionId, ids.google)),
    );
    failWith = new PermanentError("broken");
    try {
      await sync();
    } finally {
      failWith = null;
    }
    expect((await stateOf(ids.google))[0]?.completeThrough).toBe(day);
  });

  it("restates record streams by group into wh in the brand's zone", async () => {
    const outcome = await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.shopify,
      mode: "incremental",
    });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    expect(outcome.streams[0]).toMatchObject({ stream: "orders", status: "ok" });
    expect(outcome.streams[0]?.whRows).toBe(outcome.streams[0]?.rows);
    expect((await stateOf(ids.shopify))[0]?.completeThrough).toBe(addDays(dayIn(NOW, TZ), -1));
  });

  // Each test runs several syncs that list every demo order: slower than one sync.
  // Three syncs a test: about 4s alone, but one passed 30s on a busy CI runner (#540).
  describe("live ids (ADR 0041)", { timeout: 90_000 }, () => {
    const orderIds = async () =>
      (
        await conn.tenant.withWorkspace(A, (tx) =>
          tx
            .selectDistinct({ g: rawRecords.groupKey })
            .from(rawRecords)
            .where(eq(rawRecords.connectionId, ids.shopify)),
        )
      ).map((r) => r.g as string);
    const whOrders = async () =>
      (
        await conn.tenant.withWorkspace(A, (tx) =>
          tx.execute<{ n: string }>(
            sql`select count(*) as n from wh.shopify_orders where connection_id = ${ids.shopify}`,
          ),
        )
      ).rows[0]?.n;
    // An order Backcast holds from long ago, which the platform no longer has.
    const landGone = () =>
      conn.tenant.withWorkspace(A, async (tx) => {
        await tx.execute(
          sql`select ensure_month_partitions('raw.records'::regclass, '2025-01-01'::date, '2025-01-01'::date)`,
        );
        await tx.insert(rawRecords).values({
          workspaceId: A,
          connectionId: ids.shopify,
          stream: "orders",
          date: "2025-01-01",
          rowKey: '["gone"]',
          groupKey: "gone",
          payload: {},
          runId: randomUUID(),
          landedAt: new Date("2025-01-01T00:00:00Z"),
        });
      });

    it("lists after a clean read and deletes what the platform no longer has", async () => {
      await sync(ids.shopify);
      await conn.tenant.withWorkspace(A, (tx) => tx.delete(syncState));
      await landGone();
      const before = await orderIds();
      expect(before).toContain("gone");
      const outcome = await sync(ids.shopify);
      expect(outcome.streams[0]).toMatchObject({
        status: "ok",
        liveIds: { held: false, heldGroups: before.length, deleted: 1 },
      });
      expect(await orderIds()).not.toContain("gone");
      const [state] = await stateOf(ids.shopify);
      expect(state?.liveIdsAt?.toISOString()).toBe(NOW);
      expect(state?.liveIdsHeld).toBeNull();
      // Listed this run: the next one doesn't list again.
      expect((await sync(ids.shopify)).streams[0]?.liveIds).toBeUndefined();
    });

    it("holds a pass that would delete too much, and leaves the stream ok", async () => {
      liveList = async function* () {};
      const outcome = await sync(ids.shopify);
      expect(outcome.streams[0]).toMatchObject({
        status: "ok",
        liveIds: { held: expect.stringContaining("found no records on the platform") },
      });
      expect(Number(await whOrders())).toBeGreaterThan(0);
      const [state] = await stateOf(ids.shopify);
      expect(state).toMatchObject({ status: "ok", lastError: null });
      expect(state?.liveIdsHeld).toContain("found no records on the platform");
      expect(state?.liveIdsAt?.toISOString()).toBe(NOW);
    });

    it("deletes nothing when the listing fails, and tries again a day later", async () => {
      await sync(ids.shopify);
      await conn.tenant.withWorkspace(A, (tx) => tx.delete(syncState));
      await landGone();
      liveList = async function* () {
        yield "1";
        throw new PermanentError("the platform refused the list");
      };
      const outcome = await sync(ids.shopify);
      expect(outcome.streams[0]?.status).toBe("ok");
      expect(outcome.streams[0]?.liveIds).toBeUndefined();
      expect(await orderIds()).toContain("gone");
      const [state] = await stateOf(ids.shopify);
      expect(state?.liveIdsTriedAt?.toISOString()).toBe(NOW);
      expect(state?.liveIdsAt).toBeNull();
    });

    const release = (startedAt?: Date) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx
          .update(rawLiveIdListings)
          .set({ releasedAt: new Date(NOW), ...(startedAt ? { startedAt } : {}) })
          .where(eq(rawLiveIdListings.connectionId, ids.shopify)),
      );

    it("runs a released pass once at the start of the next sync, with the hold lifted", async () => {
      liveList = async function* () {
        yield "only-this-one";
      };
      expect((await sync(ids.shopify)).streams[0]?.liveIds?.held).toEqual(expect.any(String));
      const held = (await orderIds()).length;
      expect(held).toBeGreaterThan(1);
      await release();
      liveList = null;
      const outcome = await sync(ids.shopify);
      // The run's own read lands its window again after the release ran.
      expect(outcome.streams[0]?.status).toBe("ok");
      expect((await orderIds()).length).toBeLessThan(held);
      const [state] = await stateOf(ids.shopify);
      expect(state?.liveIdsHeld).toBeNull();
      const [listing] = await conn.tenant.withWorkspace(A, (tx) =>
        tx.select().from(rawLiveIdListings).where(eq(rawLiveIdListings.connectionId, ids.shopify)),
      );
      expect(listing?.releasedAt).not.toBeNull();
      // Run once: the next sync leaves the orders the last one landed.
      const after = (await orderIds()).length;
      await sync(ids.shopify);
      expect((await orderIds()).length).toBe(after);
    });

    it("leaves a released pass over 7 days old", async () => {
      liveList = async function* () {
        yield "only-this-one";
      };
      await sync(ids.shopify);
      const held = (await orderIds()).length;
      await release(new Date(Date.parse(NOW) - 8 * 86_400_000));
      liveList = null;
      await sync(ids.shopify);
      expect((await orderIds()).length).toBe(held);
      expect((await stateOf(ids.shopify))[0]?.liveIdsHeld).not.toBeNull();
    });

    it("never lists on a backfill", async () => {
      const outcome = await syncConnection(deps, {
        workspaceId: A,
        connectionId: ids.shopify,
        mode: "backfill",
      });
      if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
      expect(outcome.streams[0]?.liveIds).toBeUndefined();
    });
  });

  it("marks a login the platform refuses as needing reauth, for every connection it serves", async () => {
    await sync(ids.google);
    failWith = new ReauthRequiredError("token revoked");
    const outcome = await sync(ids.google);
    // Reauth lives on the login; with no other login, the stream is failing.
    expect(outcome.streams[0]).toMatchObject({ status: "failing", rows: 0, whRows: 0 });
    expect(outcome.streams[0]?.error).toMatch(/no login could serve.*ReauthRequiredError/);
    expect(await statusOf(login.google)).toBe("reauth_required");
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({ status: "failing", consecutiveFailures: 1 });
    // What the last good run loaded is kept.
    expect(state?.lastSuccessAt?.toISOString()).toBe(NOW);
    // The login's other connection falls back to its second login; the first isn't tried again.
    failWith = null;
    onRead = null;
    tokensSeen.length = 0;
    expect((await sync(ids.fallback)).streams[0]).toMatchObject({ status: "ok" });
    expect(tokensSeen).toEqual(["backup"]);
    expect(
      await syncConnection(deps, { workspaceId: A, connectionId: ids.google, mode: "incremental" }),
    ).toEqual({ skipped: "no login can serve the connection now" });
  });

  it("backs off a link whose refresh is denied, instead of retrying the job", async () => {
    refreshFailsWith = new AccessDeniedError("no access to this customer");
    const outcome = await sync(ids.google);
    expect(outcome.streams).toEqual([
      expect.objectContaining({ stream: "campaign_performance_daily", status: "failing" }),
    ]);
    // The login is fine; only this link waits, 2^1 minutes after its first failure.
    expect(await statusOf(login.google)).toBe("ok");
    expect(await linkOf(ids.google, login.google)).toMatchObject({
      failures: 1,
      lastError: "AccessDeniedError",
      notBefore: new Date(Date.parse(NOW) + 2 * 60_000),
    });
  });

  it("falls over to the next login when the first can't reach the account", async () => {
    failFor.set("fresh", new AccessDeniedError("customer 1 not visible to this user"));
    const outcome = await sync(ids.fallback);
    expect(outcome.streams[0]).toMatchObject({ status: "ok" });
    expect(outcome.streams[0]?.rows).toBeGreaterThan(0);
    expect(tokensSeen).toEqual(["fresh", "backup"]);
    expect(await linkOf(ids.fallback, login.google)).toMatchObject({
      failures: 1,
      lastError: "AccessDeniedError",
    });
    expect((await linkOf(ids.fallback, login.backup))?.lastOkAt?.toISOString()).toBe(NOW);
    // The same login's link to another account is untouched.
    expect(await linkOf(ids.google, login.google)).toMatchObject({ failures: 0, notBefore: null });
    expect(await statusOf(login.google)).toBe("ok");
  });

  it("waits out a spent login quota on its link, and reads through the next login", async () => {
    failFor.set("fresh", new QuotaExhaustedError("user limit", "2026-12-01T16:00:00Z", "login"));
    const outcome = await sync(ids.fallback);
    expect(outcome.streams[0]).toMatchObject({ status: "ok" });
    expect(outcome.streams[0]?.waitingUntil).toBeUndefined();
    // A spent quota isn't a failure of the link: it waits without counting one.
    expect(await linkOf(ids.fallback, login.google)).toMatchObject({
      failures: 0,
      lastError: "QuotaExhaustedError",
      notBefore: new Date("2026-12-01T16:00:00Z"),
    });
  });

  it("records the stream failing when no login is left, and backs off every link", async () => {
    failFor.set("fresh", new AccessDeniedError("denied"));
    failFor.set("backup", new AccessDeniedError("denied"));
    const outcome = await sync(ids.fallback);
    expect(outcome.streams[0]).toMatchObject({ status: "failing", rows: 0, whRows: 0 });
    expect(outcome.streams[0]?.error).toMatch(/no login could serve.*AccessDeniedError/);
    for (const loginId of [login.google, login.backup]) {
      expect((await linkOf(ids.fallback, loginId))?.failures).toBe(1);
    }
    // Every login was refused for this account: its access needs restoring, not a sign-in.
    const [state] = await stateOf(ids.fallback);
    expect(state?.lastError).toBe("access_denied");
    expect(state?.lastErrorAt?.toISOString()).toBe(NOW);
    // Neither login is marked as needing reauth, so their other accounts carry on.
    expect(await statusOf(login.google)).toBe("ok");
    expect(await statusOf(login.backup)).toBe("ok");
    expect(await linkOf(ids.google, login.google)).toMatchObject({ failures: 0, notBefore: null });
    expect(
      await syncConnection(deps, {
        workspaceId: A,
        connectionId: ids.fallback,
        mode: "incremental",
      }),
    ).toEqual({ skipped: "no login can serve the connection now" });
  });

  it("counts the logins a run skips: a dead one asks for a sign-in, a refused one doesn't", async () => {
    // The first login already needs signing in again, so the run tries only the backup.
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(logins).set({ status: "reauth_required" }).where(eq(logins.id, login.google)),
    );
    failFor.set("backup", new AccessDeniedError("denied"));
    failFor.set("backup-fresh", new AccessDeniedError("denied"));
    await sync(ids.fallback);
    expect((await stateOf(ids.fallback))[0]?.lastError).toBe("no_login");

    // The first login's link is instead backing off after this account refused it.
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.update(logins).set({ status: "ok" });
      await tx.delete(syncState);
      await tx.update(connectionLogins).set({ failures: 0, notBefore: null, lastError: null });
      await tx
        .update(connectionLogins)
        .set({
          failures: 1,
          lastError: "AccessDeniedError",
          notBefore: new Date(Date.parse(NOW) + 60 * 60_000),
        })
        .where(
          and(
            eq(connectionLogins.connectionId, ids.fallback),
            eq(connectionLogins.loginId, login.google),
          ),
        );
    });
    await sync(ids.fallback);
    expect((await stateOf(ids.fallback))[0]?.lastError).toBe("access_denied");
  });

  it("asks for a sign-in when one login is refused and the other needs reauth", async () => {
    failFor.set("fresh", new AccessDeniedError("denied"));
    failFor.set("backup", new ReauthRequiredError("revoked"));
    failFor.set("backup-fresh", new ReauthRequiredError("revoked"));
    const outcome = await sync(ids.fallback);
    expect(outcome.streams[0]).toMatchObject({ status: "failing" });
    const [state] = await stateOf(ids.fallback);
    expect(state?.lastError).toBe("no_login");
    expect(await statusOf(login.google)).toBe("ok");
    expect(await statusOf(login.backup)).toBe("reauth_required");
  });

  it("refreshes a backup login's early-revoked token before giving up on it", async () => {
    failFor.set("fresh", new AccessDeniedError("denied"));
    rejectToken = "backup";
    const outcome = await sync(ids.fallback);
    expect(outcome.streams[0]).toMatchObject({ status: "ok" });
    expect(tokensSeen).toEqual(["fresh", "backup", "backup-fresh"]);
    expect(await statusOf(login.backup)).toBe("ok");
  });

  it("backs the link off, not the login, when a refresh mid-stream comes back broken", async () => {
    rejectToken = "fresh";
    brokenRefreshOf = "fresh";
    const outcome = await sync(ids.google);
    expect(outcome.streams[0]).toMatchObject({ status: "failing" });
    expect(await statusOf(login.google)).toBe("ok");
    expect(await linkOf(ids.google, login.google)).toMatchObject({
      failures: 1,
      lastError: "PermanentError",
    });
  });

  it("waits for a login's own quota when no login is left, rather than failing", async () => {
    failFor.set("fresh", new QuotaExhaustedError("user limit", "2026-12-01T16:00:00Z", "login"));
    const outcome = await sync(ids.google);
    expect(outcome.streams[0]).toMatchObject({ status: "quota_exhausted" });
    // Waiting isn't failing: the outcome carries no error.
    expect(outcome.streams[0]?.error).toBeUndefined();
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T16:00:00.000Z"),
      consecutiveFailures: 0,
      lastError: null,
    });
    // The login itself still works: only its link waits.
    expect(await statusOf(login.google)).toBe("ok");
  });

  it("waits an hour for a login's quota when the platform doesn't say when it resets", async () => {
    failFor.set("fresh", new QuotaExhaustedError("user limit", undefined, "login"));
    await sync(ids.google);
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T16:00:00.000Z"),
    });
  });

  it("waits when the login's quota runs out as it refreshes", async () => {
    refreshFailsWith = new QuotaExhaustedError("user limit", "2026-12-01T15:30:00Z", "login");
    await sync(ids.google);
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T15:30:00.000Z"),
    });
  });

  it("waits on one login's quota even when the other login is refused", async () => {
    failFor.set("fresh", new QuotaExhaustedError("user limit", "2026-12-01T16:00:00Z", "login"));
    failFor.set("backup", new AccessDeniedError("denied"));
    failFor.set("backup-fresh", new AccessDeniedError("denied"));
    await sync(ids.fallback);
    const [state] = await stateOf(ids.fallback);
    expect(state).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T16:00:00.000Z"),
    });
  });

  it("waits for whichever login refills first, counting one still waiting from an earlier run", async () => {
    // The first login spent its own quota in an earlier run; it refills at 15:30.
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .update(connectionLogins)
        .set({
          lastError: "QuotaExhaustedError",
          notBefore: new Date("2026-12-01T15:30:00Z"),
        })
        .where(
          and(
            eq(connectionLogins.connectionId, ids.fallback),
            eq(connectionLogins.loginId, login.google),
          ),
        ),
    );
    failFor.set("backup", new QuotaExhaustedError("user limit", "2026-12-01T17:00:00Z", "login"));
    failFor.set(
      "backup-fresh",
      new QuotaExhaustedError("user limit", "2026-12-01T17:00:00Z", "login"),
    );
    await sync(ids.fallback);
    expect((await stateOf(ids.fallback))[0]).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T15:30:00Z"),
    });

    // The backup refused instead: the first login's wait still wins over the refusal.
    failFor.set("backup", new AccessDeniedError("denied"));
    failFor.set("backup-fresh", new AccessDeniedError("denied"));
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.delete(syncState);
      await tx
        .update(connectionLogins)
        .set({ failures: 0, notBefore: null, lastError: null })
        .where(
          and(
            eq(connectionLogins.connectionId, ids.fallback),
            eq(connectionLogins.loginId, login.backup),
          ),
        );
    });
    await sync(ids.fallback);
    expect((await stateOf(ids.fallback))[0]).toMatchObject({
      status: "quota_exhausted",
      notBefore: new Date("2026-12-01T15:30:00Z"),
    });
  });

  it("asks for a sign-in over a login's quota when the other login needs one", async () => {
    failFor.set("fresh", new QuotaExhaustedError("user limit", "2026-12-01T16:00:00Z", "login"));
    failFor.set("backup", new ReauthRequiredError("revoked"));
    failFor.set("backup-fresh", new ReauthRequiredError("revoked"));
    await sync(ids.fallback);
    const [state] = await stateOf(ids.fallback);
    expect(state).toMatchObject({ status: "failing", lastError: "no_login" });
    expect(await statusOf(login.backup)).toBe("reauth_required");
  });

  it("marks a login with no credentials as needing reauth, and fails its streams", async () => {
    const outcome = await sync(ids.noCredentials);
    expect(outcome.streams).toEqual([
      expect.objectContaining({ stream: "campaign_performance_daily", status: "failing" }),
    ]);
    expect(outcome.streams[0]?.error).toMatch(/MissingCredentialsError/);
    expect(await statusOf(login.empty)).toBe("reauth_required");
  });

  it("skips disabled connections, unknown providers and other workspaces' connections", async () => {
    const run = (workspaceId: string, connectionId: string) =>
      syncConnection(deps, { workspaceId, connectionId, mode: "incremental" });
    expect(await run(A, ids.disabled)).toEqual({ skipped: "connection is disabled" });
    expect(await run(A, ids.unknown)).toEqual({ skipped: "no connector for carrier-pigeon" });
    expect(await run(A, ids.noLogin)).toEqual({ skipped: "the connection has no login" });
    expect(await run(B, ids.google)).toEqual({ skipped: "no such connection in this workspace" });
    expect(await stateOf(ids.disabled)).toEqual([]);
  });

  it("refreshes a token the platform rejects early, and reads again", async () => {
    // The first read gets a token the platform has already revoked.
    await conn.tenant.withWorkspace(A, (tx) =>
      putCredentials(tx, deps.vault, A, login.google, {
        credentials: { token: "revoked" },
        expiresAt: "2027-06-01T00:00:00Z",
      }),
    );
    rejectToken = "revoked";
    const outcome = await sync(ids.google);
    expect(outcome.streams[0]).toMatchObject({ status: "ok" });
    expect(tokensSeen).toEqual(["revoked", "fresh"]);
    expect(refreshes).toBe(1);
  });

  it("waits out a spent quota without calling the platform", async () => {
    failWith = new QuotaExhaustedError("daily quota", "2026-12-02T00:00:00Z");
    expect((await sync(ids.google)).streams[0]).toMatchObject({ status: "quota_exhausted" });
    tokensSeen.length = 0;
    const again = await sync(ids.google);
    expect(again.streams[0]).toMatchObject({ waitingUntil: "2026-12-02T00:00:00.000Z" });
    expect(tokensSeen).toEqual([]);
    const [state] = await stateOf(ids.google);
    expect(state).toMatchObject({ status: "quota_exhausted", consecutiveFailures: 0 });
  });

  it("records rows the raw table refuses, and runs the next stream", async () => {
    const outcome = await sync(ids.csv);
    expect(outcome.streams).toEqual([
      expect.objectContaining({ stream: "refused", status: "failing", rows: 0 }),
      expect.objectContaining({
        stream: "accepted",
        status: "ok",
        rows: 1,
        whRows: 0,
        warning: "no wh mapping for csv/accepted: rows stay in raw",
      }),
    ]);
    expect(outcome.streams[0]?.error).toMatch(/ContractViolationError/);
    // Rows that stayed in raw make no day complete: wh doesn't have them.
    const states = await stateOf(ids.csv);
    const accepted = states.find((r) => r.stream === "accepted");
    expect(accepted?.completeThrough).toBeNull();
    expect(accepted?.lastError).toBeNull();
    expect(states.find((r) => r.stream === "refused")?.lastError).toBe("bad_data");
  });

  it("keeps why a stream last failed as a code, until a clean run clears it", async () => {
    failWith = new PermanentError('400 Bad Request: {"token":"secret-looking"}');
    await sync(ids.google);
    const [failed] = await stateOf(ids.google);
    expect(failed).toMatchObject({ status: "failing", lastError: "platform_refused" });
    expect(failed?.lastErrorAt?.toISOString()).toBe(NOW);
    // Only the code is kept: nothing of the platform's message reaches the row.
    expect(JSON.stringify(failed)).not.toContain("secret-looking");
    // A spent quota isn't a failure: the error stays as it was.
    failWith = new QuotaExhaustedError("daily quota", "2026-12-02T00:00:00Z");
    await sync(ids.google);
    expect((await stateOf(ids.google))[0]).toMatchObject({
      status: "quota_exhausted",
      lastError: "platform_refused",
    });
    failWith = null;
    onRead = null;
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(syncState).set({ notBefore: null }).where(eq(syncState.connectionId, ids.google)),
    );
    await sync(ids.google);
    expect((await stateOf(ids.google))[0]).toMatchObject({
      status: "ok",
      lastError: null,
      lastErrorAt: null,
    });
  });

  it("keeps each workspace's sync state to itself", async () => {
    await sync(ids.google);
    expect(await stateOf(ids.google)).toHaveLength(1);
    const seenByB = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(syncState));
    expect(seenByB).toEqual([]);
    // B can't write state onto A's connection either.
    await expect(
      conn.tenant.withWorkspace(B, (tx) =>
        tx.insert(syncState).values({ workspaceId: B, connectionId: ids.google, stream: "x" }),
      ),
    ).rejects.toThrow();
  });

  it("keeps no state from a run whose connection was remapped meanwhile", async () => {
    const remap = (account: string) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx.update(connections).set({ config: { account } }).where(eq(connections.id, ids.google)),
      );
    const remapping = {
      ...google,
      streams: google.streams.map((s) => ({
        ...s,
        read: async (...args: Parameters<typeof s.read>) => {
          await remap("2");
          return s.read(...args);
        },
      })),
    } as ConnectorDefinition<unknown, unknown>;
    try {
      const outcome = await syncConnection(
        { ...deps, connectors: new Map([["google-ads", remapping]]) },
        { workspaceId: A, connectionId: ids.google, mode: "incremental" },
      );
      if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
      // Nothing says the old mapping's backfill happened: the next run starts over.
      expect(await stateOf(ids.google)).toEqual([]);
    } finally {
      await remap("1");
    }
    await sync(ids.google);
    expect(await stateOf(ids.google)).toHaveLength(1);
  });

  it("keeps a run's state when only the picked fields changed meanwhile (ADR 0044)", async () => {
    const setConfig = (config: Record<string, unknown>) =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx.update(connections).set({ config }).where(eq(connections.id, ids.google)),
      );
    const picking = {
      ...google,
      streams: google.streams.map((s) => ({
        ...s,
        read: async (...args: Parameters<typeof s.read>) => {
          await setConfig({ account: "1", picks: [] });
          return s.read(...args);
        },
      })),
    } as ConnectorDefinition<unknown, unknown>;
    try {
      const outcome = await syncConnection(
        { ...deps, connectors: new Map([["google-ads", picking]]) },
        { workspaceId: A, connectionId: ids.google, mode: "incremental" },
      );
      if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
      expect(await stateOf(ids.google)).toHaveLength(1);
    } finally {
      await setConfig({ account: "1" });
    }
  });

  describe("picked fields (ADR 0044)", () => {
    const formId = {
      id: "customEvent:form_id",
      kind: "dimension" as const,
      family: "event",
      label: "Form ID",
    };
    let gone: string[] = [];
    let catalogReads = 0;
    const picking = {
      ...google,
      fields: {
        families: [
          {
            id: "event",
            label: "Events",
            cutOf: "campaign_performance_daily",
            baseDimensions: ["campaignId"],
            standardMetrics: [
              { id: "clicks", type: "count" as const, aggregation: "sum" as const, key: "clicks" },
            ],
            rankBy: "clicks",
          },
        ],
        catalog: () => {
          catalogReads++;
          return Promise.resolve(
            gone.includes(formId.id) ? [] : [{ ...formId, origin: "metadata" as const }],
          );
        },
        check: () => Promise.resolve({ ok: true as const }),
        read: (_ctx: unknown, request: PickedReadRequest) => {
          const rows: PickedRow[] = [];
          for (const unit of request.units) {
            if (unit.dimensions.some((d) => gone.includes(d))) continue;
            for (let d = request.window.from; d <= request.window.to; d = addDays(d, 1)) {
              rows.push({
                pick: unit.pick,
                date: d,
                period: "day",
                dims: { [formId.id]: "contact" },
                metric: "clicks",
                value: "3",
              });
            }
          }
          return Promise.resolve({ rows, missing: gone });
        },
      },
    } as ConnectorDefinition<unknown, unknown>;
    const run = (mode: "incremental" | "backfill") =>
      syncConnection(
        { ...deps, connectors: new Map([["google-ads", picking]]) },
        { workspaceId: A, connectionId: ids.google, mode },
      );
    const pickedRows = () =>
      conn.tenant.withWorkspace(A, (tx) =>
        tx.select().from(pickedDaily).where(eq(pickedDaily.connectionId, ids.google)),
      );
    const pickStatus = async () =>
      (
        await conn.tenant.withWorkspace(A, (tx) =>
          tx
            .select({ status: connectionFieldPicks.status })
            .from(connectionFieldPicks)
            .where(eq(connectionFieldPicks.connectionId, ids.google)),
        )
      )[0]?.status;

    beforeEach(async () => {
      gone = [];
      await conn.tenant.withWorkspace(A, async (tx) => {
        await tx
          .update(connections)
          .set({ config: { account: "1", picks: [{ key: formId.id, fields: [formId] }] } })
          .where(eq(connections.id, ids.google));
        await tx
          .insert(connectionFieldPicks)
          .values({
            workspaceId: A,
            connectionId: ids.google,
            pickKey: formId.id,
            fields: [{ ...formId, key: "ga4.custom_event.form_id" }],
            key: "ga4.custom_event.form_id",
          })
          .onConflictDoNothing();
      });
    });

    afterEach(async () => {
      await conn.tenant.withWorkspace(A, async (tx) => {
        await tx.delete(pickedDaily).where(eq(pickedDaily.connectionId, ids.google));
        await tx
          .delete(connectionFieldPicks)
          .where(eq(connectionFieldPicks.connectionId, ids.google));
        await tx
          .update(connections)
          .set({ config: { account: "1" } })
          .where(eq(connections.id, ids.google));
        await tx
          .delete(syncState)
          .where(
            and(eq(syncState.connectionId, ids.google), eq(syncState.stream, "picked_fields")),
          );
      });
    });

    it("lands picks after the standard streams, then backfills them until they're live", async () => {
      const outcome = await run("incremental");
      if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
      expect(outcome.streams.map((s) => [s.stream, s.status])).toEqual([
        ["campaign_performance_daily", "ok"],
        ["picked_fields", "ok"],
      ]);
      const rows = await pickedRows();
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0]).toMatchObject({ pickKey: formId.id, metric: "clicks", sourceTz: TZ });
      const raw = await conn.tenant.withWorkspace(A, (tx) =>
        tx.select().from(rawRecords).where(eq(rawRecords.stream, "picked_fields")),
      );
      expect(raw.every((r) => r.groupKey === formId.id)).toBe(true);
      // Every pick read through yesterday, so queries can read through it too.
      const [picked] = (await stateOf(ids.google)).filter((s) => s.stream === "picked_fields");
      expect(picked?.completeThrough).toBe(addDays(dayIn(NOW, TZ), -1));
      expect(await pickStatus()).toBe("backfilling");
      for (let i = 0; i < 10 && (await pickStatus()) !== "live"; i++) await run("backfill");
      expect(await pickStatus()).toBe("live");
      const days = new Set((await pickedRows()).map((r) => r.date));
      expect(days.size).toBe(365);
    });

    it("marks a pick missing when the platform no longer has its field, keeping its rows", async () => {
      await run("incremental");
      const held = (await pickedRows()).length;
      gone = [formId.id];
      const outcome = await run("incremental");
      if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
      expect(outcome.streams.find((s) => s.stream === "picked_fields")?.status).toBe("ok");
      expect(await pickStatus()).toBe("missing");
      expect(await pickedRows()).toHaveLength(held);
    });

    it("reads the catalog once a day: a field gone is missing, one back is backfilling again, family metrics written", async () => {
      catalogReads = 0;
      await run("incremental");
      expect(catalogReads).toBe(1);
      const [pick] = await conn.tenant.withWorkspace(A, (tx) =>
        tx
          .select()
          .from(connectionFieldPicks)
          .where(eq(connectionFieldPicks.connectionId, ids.google)),
      );
      expect(pick?.lastSeenAt).not.toBeNull();
      expect(pick?.familyMetrics).toEqual({ clicks: "clicks" });
      // Read today already: the next run doesn't ask again.
      await run("incremental");
      expect(catalogReads).toBe(1);
      // A day on, the field's gone from the catalog, then back.
      const dayAgo = new Date(Date.parse(NOW) - 25 * 3600 * 1000);
      const age = () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .update(connectionFieldPicks)
            .set({ lastSeenAt: dayAgo })
            .where(eq(connectionFieldPicks.connectionId, ids.google)),
        );
      await age();
      gone = [formId.id];
      await run("incremental");
      expect(catalogReads).toBe(2);
      expect(await pickStatus()).toBe("missing");
      gone = [];
      await age();
      await run("incremental");
      expect(await pickStatus()).toBe("backfilling");
    });
  });

  it("backfills only the days asked for, and leaves the stream's own state alone", async () => {
    await sync(ids.google);
    const [before] = await stateOf(ids.google);
    windowsRead.length = 0;
    const today = dayIn(NOW, TZ);
    const range = { from: addDays(today, -120), to: addDays(today, -100) };
    const outcome = await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "backfill",
      range,
    });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    expect(outcome.streams[0]).toMatchObject({ status: "ok" });
    expect(outcome.streams[0]?.rows).toBeGreaterThan(0);
    expect(windowsRead).toEqual([range]);
    const [after] = await stateOf(ids.google);
    expect(after).toMatchObject({
      cursor: before?.cursor,
      backfilledFrom: before?.backfilledFrom,
      lastSuccessAt: before?.lastSuccessAt,
      completeThrough: before?.completeThrough,
      status: "ok",
    });
    // Older than twelve months: nothing to read, and nothing recorded.
    windowsRead.length = 0;
    const old = await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "backfill",
      range: { from: addDays(today, -800), to: addDays(today, -700) },
    });
    expect(old).toMatchObject({ streams: [] });
    expect(windowsRead).toEqual([]);
  });

  it("doesn't count a backfill cut off by its deadline as a failure", async () => {
    await sync(ids.google);
    const [before] = await stateOf(ids.google);
    const deadline = new AbortController();
    onRead = () => deadline.abort();
    failWith = new TransientError("aborted");
    const today = dayIn(NOW, TZ);
    const outcome = await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "backfill",
      range: { from: addDays(today, -40), to: addDays(today, -35) },
      signal: deadline.signal,
    });
    if (outcome.skipped !== undefined) throw new Error(outcome.skipped);
    const [after] = await stateOf(ids.google);
    expect(after).toMatchObject({
      status: "ok",
      consecutiveFailures: 0,
      lastError: before?.lastError ?? null,
      backfilledFrom: before?.backfilledFrom,
    });
  });

  it("records a failed backfill on the stream, without moving its backfill", async () => {
    await sync(ids.google);
    const [before] = await stateOf(ids.google);
    failWith = new PermanentError("400");
    const today = dayIn(NOW, TZ);
    await syncConnection(deps, {
      workspaceId: A,
      connectionId: ids.google,
      mode: "backfill",
      range: { from: addDays(today, -40), to: addDays(today, -35) },
    });
    const [after] = await stateOf(ids.google);
    expect(after).toMatchObject({
      status: "failing",
      consecutiveFailures: 1,
      lastError: "platform_refused",
      backfilledFrom: before?.backfilledFrom,
    });
  });

  it("stops before the next stream once its signal is aborted", async () => {
    await expect(
      syncConnection(deps, {
        workspaceId: A,
        connectionId: ids.csv,
        mode: "incremental",
        signal: AbortSignal.abort(new Error("job expired")),
      }),
    ).rejects.toThrow(/job expired/);
  });
});
