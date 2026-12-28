// A host's number of syncs at once per workspace, on real pg-boss and Postgres. No test sleeps to
// show that a sync does NOT start: it queues another workspace's sync after it and waits for that
// one to run, which proves a slot was free and passed over the older job. Every slot polls on its
// own, so each count is also checked as a maximum over the whole test.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  jobQueue,
  logins,
  queueBackfill,
  queueSync,
  syncRoom,
  systemDatabase,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import type { HostServices } from "@backcast/plugin-api";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatch,
  PER_WORKER,
  PER_WORKSPACE,
  startSyncs,
  type SyncRunnerDeps,
} from "../src/dispatch.ts";
import { concurrencyById } from "../src/sync-concurrency.ts";

const WAIT = { timeout: 30_000, interval: 50 };
const providers = ["google-ads"];

describe.runIf(adminUrl)("syncConcurrency", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let app: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  const workers: PgBoss[] = [];
  let boss: PgBoss;
  const log = { info: vi.fn(), warn: vi.fn() };

  /** Syncs running now, each held until the test releases it. */
  let held: { workspaceId: string; connectionId: string; release: () => void }[] = [];
  let most = new Map<string, number>();
  const running = (id: string) =>
    held.filter((h) => h.workspaceId === id || h.connectionId === id).length;

  const sync: SyncRunnerDeps["sync"] = async ({ workspaceId, connectionId }) => {
    await new Promise<void>((release) => {
      held.push({ workspaceId, connectionId, release });
      for (const id of [workspaceId, connectionId]) {
        most.set(id, Math.max(most.get(id) ?? 0, running(id)));
      }
    });
    held = held.filter((h) => h.connectionId !== connectionId);
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_concurrency", { jobs: true });
    app = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await app?.close();
    await db?.drop();
  });

  beforeEach(async () => {
    held = [];
    most = new Map();
    log.info.mockClear();
    log.warn.mockClear();
    boss = await worker();
  }, 60_000);

  // Every test ends with nothing queued or running, and its connections no longer due.
  afterEach(async () => {
    const draining = setInterval(() => held.forEach((h) => h.release()), 20);
    try {
      await vi.waitFor(async () => {
        const { rows } = await admin.query(
          `select id from pgboss.job where name = 'sync.connection'
           and state in ('created', 'retry', 'active')`,
        );
        expect(rows).toHaveLength(0);
      }, WAIT);
    } finally {
      clearInterval(draining);
    }
    await Promise.all(workers.splice(0).map((b) => b.stop({ graceful: false, close: true })));
    const all = await system.workspaceIds();
    for (const ws of all) {
      await app.tenant.withWorkspace(ws, (tx) => tx.update(connections).set({ enabled: false }));
    }
  }, 60_000);

  /** Another worker process's job runner, with its four slots, once pg-boss has heard from it. */
  async function worker(): Promise<PgBoss> {
    const own = jobQueue(db.appUrl, { heartbeatSeconds: 1 });
    own.on("error", () => {});
    await own.start();
    workers.push(own);
    await startSyncs({ boss: own, system, providers, log, sync });
    const room = workers.length * (PER_WORKER - 1);
    await vi.waitFor(async () => expect(await syncRoom(own)).toBe(room), WAIT);
    return own;
  }

  /** A workspace with `n` connections, all due. */
  async function workspace(n: number) {
    const ws = randomUUID();
    const brandId = randomUUID();
    const loginId = randomUUID();
    const ids = Array.from({ length: n }, () => randomUUID());
    await app.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brandId,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(logins).values({
        workspaceId: ws,
        id: loginId,
        provider: "google-ads",
        label: "Google",
        identityKey: loginId,
      });
      for (const id of ids) {
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId,
          provider: "google-ads",
          externalAccountId: id,
          name: "c",
        });
        await tx.insert(connectionLogins).values({
          workspaceId: ws,
          connectionId: id,
          loginId,
          provider: "google-ads",
          priority: 0,
        });
      }
    });
    return { id: ws, connections: ids };
  }

  const dispatchWith = (syncConcurrency?: HostServices["syncConcurrency"]) =>
    dispatch({ boss, system, providers, log, syncConcurrency });

  type Workspace = Awaited<ReturnType<typeof workspace>>;
  /** Queues a sync of each of the workspace's connections, as "Sync now" does. */
  const syncAll = async (ws: Workspace, concurrency?: number) => {
    for (const connectionId of ws.connections) {
      await queueSync(boss, { workspaceId: ws.id, connectionId }, concurrency);
    }
  };

  /** Queues a sync of a workspace of its own and waits for it to run: a slot was free for it. */
  async function anotherGetsATurn() {
    const other = await workspace(1);
    await syncAll(other);
    await vi.waitFor(() => expect(running(other.id)).toBe(1), WAIT);
  }

  it("runs more at once for a raised workspace, and still leaves another its turn", async () => {
    const big = await workspace(8);
    // Six of its eight get a turn in one dispatch, not two.
    expect(await dispatchWith((w) => (w.id === big.id ? 6 : 2))).toBe(6);
    await vi.waitFor(() => expect(running(big.id)).toBe(3), WAIT);
    // Three of its syncs still wait, all older than this one. The one worker's fourth slot is free
    // for it though nothing has finished.
    await anotherGetsATurn();
    expect(running(big.id)).toBe(3);

    // As syncs finish, the rest run, never more than three at once here, nor two of one connection.
    // Another sync of each running one waits behind it.
    for (const { workspaceId, connectionId } of held.filter((h) => h.workspaceId === big.id)) {
      expect(await queueSync(boss, { workspaceId, connectionId }, 6)).not.toBeNull();
    }
    const draining = setInterval(() => held.forEach((h) => h.release()), 20);
    try {
      await vi.waitFor(
        () => expect(big.connections.filter((c) => most.has(c))).toHaveLength(6),
        WAIT,
      );
    } finally {
      clearInterval(draining);
    }
    expect(most.get(big.id)).toBe(3);
    for (const c of big.connections) expect(most.get(c) ?? 0).toBeLessThanOrEqual(1);
  }, 90_000);

  it("runs more with more workers, and still can't take every slot", async () => {
    await worker();
    const big = await workspace(10);
    expect(await dispatchWith(() => 10)).toBe(10);
    await vi.waitFor(() => expect(running(big.id)).toBe(6), WAIT);
    await anotherGetsATurn();
    await anotherGetsATurn();
    expect(held).toHaveLength(2 * PER_WORKER);
    expect(most.get(big.id)).toBe(6);
  }, 90_000);

  it("keeps to the number across workers, and leaves the rest to others", async () => {
    await worker();
    await worker();
    const big = await workspace(8);
    expect(await dispatchWith(() => 4)).toBe(4);
    await syncAll(big, 4);
    // Three workers could give it nine; its number is four.
    await vi.waitFor(() => expect(running(big.id)).toBe(4), WAIT);
    // Every slot left goes to others, each a workspace of its own.
    for (let i = 0; i < 3 * PER_WORKER - 4; i++) await anotherGetsATurn();
    expect(most.get(big.id)).toBe(4);
  }, 90_000);

  it("counts syncs and backfills a person starts toward the same number", async () => {
    const big = await workspace(4);
    const range = { from: "2026-01-01", to: "2026-01-31" };
    for (const connectionId of big.connections.slice(0, 2)) {
      await queueBackfill(boss, { workspaceId: big.id, connectionId, ...range }, 3);
    }
    // The first two already have a backfill waiting; the others get a sync.
    await syncAll(big, 3);
    await vi.waitFor(() => expect(running(big.id)).toBe(3), WAIT);
    await anotherGetsATurn();
    expect(most.get(big.id)).toBe(3);
  }, 90_000);

  it("falls back to two when the host's service throws, and says so", async () => {
    const ws = await workspace(5);
    const queued = await dispatchWith(() => {
      throw new Error("host down");
    });
    expect(queued).toBe(PER_WORKSPACE);
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/syncConcurrency service failed/),
      { workspaceId: ws.id, error: "Error" },
    );
    // The rest wait, though slots are free: others take both.
    await syncAll(ws);
    await vi.waitFor(() => expect(running(ws.id)).toBe(PER_WORKSPACE), WAIT);
    await anotherGetsATurn();
    await anotherGetsATurn();
    expect(most.get(ws.id)).toBe(PER_WORKSPACE);
  }, 90_000);

  it("stays at two with no host service, and goes down to one when told", async () => {
    const plain = await workspace(4);
    expect(await dispatchWith()).toBe(PER_WORKSPACE);
    await vi.waitFor(() => expect(running(plain.id)).toBe(PER_WORKSPACE), WAIT);

    const small = await workspace(3);
    await syncAll(small, 1);
    await vi.waitFor(() => expect(running(small.id)).toBe(1), WAIT);
    await anotherGetsATurn();
    expect(most.get(small.id)).toBe(1);
    expect(most.get(plain.id)).toBe(PER_WORKSPACE);
  }, 90_000);

  it("asks by id and slug for a running job's workspace, and nothing without the service", async () => {
    const ws = await workspace(0);
    const asked = vi.fn(() => 5);
    const deps = { tenant: app.tenant, log };
    expect(await concurrencyById({ ...deps, syncConcurrency: asked }, ws.id)).toBe(5);
    expect(asked).toHaveBeenCalledWith({ id: ws.id, slug: `w${ws.id.slice(0, 8)}` });
    expect(await concurrencyById(deps, ws.id)).toBeUndefined();
  });
});
