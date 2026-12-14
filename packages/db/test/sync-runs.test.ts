// Sync runs (migration 0074): the worker records each run inside its workspace, syncJobs reads
// them with the jobs waiting in the queue, as backcast_system for every workspace and as
// backcast_app for its own only, and the sweep deletes runs past their keeping time.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  createSyncQueue,
  finishSyncRun,
  jobQueue,
  queueSync,
  startSyncRun,
  syncJobs,
  syncRuns,
  systemDatabase,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("sync runs", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  let systemPool: pg.Pool;
  let system: SystemDatabase;
  let boss: PgBoss;
  const A = randomUUID();
  const B = randomUUID();
  const a1 = randomUUID();
  const a2 = randomUUID();
  const b1 = randomUUID();
  const since = new Date(Date.now() - 60 * 60_000);

  /** Puts a run in as the admin, at fixed times. */
  const insertRun = async (
    workspaceId: string,
    connectionId: string,
    state: string,
    startedAgo: string,
    finishedAgo: string | null,
  ) => {
    await admin.query(
      `insert into sync_runs (workspace_id, connection_id, state, started_at, finished_at)
       values ($1, $2, $3, now() - $4::interval, now() - $5::interval)`,
      [workspaceId, connectionId, state, startedAgo, finishedAgo],
    );
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_sync_runs", { jobs: true });
    conn = connect(db.appUrl, { max: 2 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    systemPool = new pg.Pool({ connectionString: db.systemUrl, max: 2 });
    system = systemDatabase(db.systemUrl);
    for (const ws of [A, B]) {
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.insert(workspaces).values({ id: ws, name: "w", slug: `sr-${ws.slice(0, 8)}` }),
      );
    }
    boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    await createSyncQueue(boss);
  }, 120_000);

  afterAll(async () => {
    await boss?.stop({ graceful: false, close: true });
    await system?.close();
    await systemPool?.end();
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("records a run's start and its end, once", async () => {
    const id = await startSyncRun(conn.tenant, { workspaceId: A, connectionId: a1 });
    const row = async () =>
      (
        await admin.query<{ state: string; finished: boolean }>(
          "select state, finished_at is not null as finished from sync_runs where id = $1",
          [id],
        )
      ).rows[0];
    expect(await row()).toEqual({ state: "running", finished: false });
    await finishSyncRun(conn.tenant, { workspaceId: A, id, state: "succeeded" });
    expect(await row()).toEqual({ state: "succeeded", finished: true });
    // A second finish changes nothing.
    await finishSyncRun(conn.tenant, { workspaceId: A, id, state: "failed" });
    expect(await row()).toEqual({ state: "succeeded", finished: true });
    // From another workspace, a run can't be finished, nor one recorded for A.
    const other = await startSyncRun(conn.tenant, { workspaceId: A, connectionId: a1 });
    await finishSyncRun(conn.tenant, { workspaceId: B, id: other, state: "failed" });
    expect(
      (await admin.query("select state from sync_runs where id = $1", [other])).rows[0],
    ).toEqual({ state: "running" });
    await expect(
      conn.tenant.withWorkspace(B, (tx) =>
        tx.insert(syncRuns).values({ workspaceId: A, connectionId: a1 }),
      ),
    ).rejects.toThrow();
    await admin.query("delete from sync_runs");
  });

  it("lists runs and queued jobs, so a host can count a backlog and sum minutes", async () => {
    // A: one 10-minute success and one 5-minute failure in the window, one running now, one that
    // ended before the window, and one whose worker stopped an hour ago.
    await insertRun(A, a1, "succeeded", "40 minutes", "30 minutes");
    await insertRun(A, a2, "failed", "20 minutes", "15 minutes");
    await insertRun(A, a1, "running", "2 minutes", null);
    await insertRun(A, a2, "succeeded", "3 hours", "170 minutes");
    await insertRun(A, a2, "running", "50 minutes", null);
    await insertRun(A, a1, "running", "5 hours", null);
    await insertRun(B, b1, "succeeded", "10 minutes", "5 minutes");
    // Queued: one of A's connections and B's.
    expect(await queueSync(boss, { workspaceId: A, connectionId: a2 })).not.toBeNull();
    expect(await queueSync(boss, { workspaceId: B, connectionId: b1 })).not.toBeNull();

    const sys = drizzle(systemPool);
    const ofA = await syncJobs(sys, { workspaceId: A, since });
    expect(ofA.map((j) => [j.connectionId, j.state])).toEqual([
      [a2, "failed"], // its worker stopped 50 minutes ago: past its job's expiry, so failed
      [a1, "succeeded"],
      [a2, "failed"],
      [a1, "running"],
      [a2, "queued"],
    ]);
    expect(ofA.every((j) => j.workspaceId === A)).toBe(true);
    const queued = ofA.filter((j) => j.state === "queued");
    expect(queued).toEqual([
      { workspaceId: A, connectionId: a2, state: "queued", startedAt: null, finishedAt: null },
    ]);
    const minutes = ofA
      .filter((j) => j.startedAt && j.finishedAt)
      .reduce(
        (sum, j) => sum + ((j.finishedAt as Date).getTime() - (j.startedAt as Date).getTime()),
        0,
      );
    expect(Math.round(minutes / 60_000)).toBe(15);
    const stopped = ofA.find((j) => j.state === "failed" && j.finishedAt === null);
    expect(stopped?.startedAt).toBeInstanceOf(Date);

    // Every workspace, as backcast_system: B's too.
    const all = await syncJobs(sys, { since });
    expect(all.filter((j) => j.workspaceId === B).map((j) => j.state)).toEqual([
      "succeeded",
      "queued",
    ]);
    expect(all).toHaveLength(ofA.length + 2);
    // In a transaction, the same.
    expect(await sys.transaction((tx) => syncJobs(tx, { workspaceId: A, since }))).toEqual(ofA);
  });

  it("as backcast_app inside a workspace, sees only that workspace's runs and queued jobs", async () => {
    const inA = await conn.tenant.withWorkspace(A, (tx) => syncJobs(tx, { since }));
    expect(inA.length).toBeGreaterThan(0);
    expect(inA.every((j) => j.workspaceId === A)).toBe(true);
    // Asking for B from inside A finds nothing, though B has a run and a queued job.
    expect(
      await conn.tenant.withWorkspace(A, (tx) => syncJobs(tx, { workspaceId: B, since })),
    ).toEqual([]);
    // With no workspace set, nothing at all.
    const pool = new pg.Pool({ connectionString: db.appUrl, max: 1 });
    try {
      expect(await syncJobs(drizzle(pool), { since })).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("sweeps runs that ended before the cutoff, and runs that never finished", async () => {
    await admin.query("delete from sync_runs");
    await insertRun(A, a1, "succeeded", "40 days", "40 days");
    await insertRun(A, a1, "running", "41 days", null);
    await insertRun(A, a1, "succeeded", "36 days", "34 days");
    await insertRun(B, b1, "failed", "1 day", "1 day");
    expect(await system.sweepSyncRuns(new Date(Date.now() - 35 * 86_400_000))).toBe(2);
    const { rows } = await admin.query<{ n: number }>("select count(*)::int as n from sync_runs");
    expect(rows[0]?.n).toBe(2);
  });
});
