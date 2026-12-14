// The sync job records each run (sync_runs): started as the job starts, succeeded or failed as it
// ends, a retry as a run of its own. Recording never fails a sync.
import { randomUUID } from "node:crypto";
import {
  connect,
  finishSyncRun,
  jobQueue,
  queueSync,
  startSyncRun,
  syncJobs,
  systemDatabase,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordedSync, startSyncs, type SyncRunRecorder } from "../src/dispatch.ts";

const quiet = { info: () => {}, warn: () => {} };
const signal = new AbortController().signal;
const payload = { workspaceId: randomUUID(), connectionId: randomUUID() };

describe("recordedSync", () => {
  const recorder = () => {
    const calls: string[] = [];
    const runs: SyncRunRecorder = {
      start: (run) => {
        calls.push(`start ${run.connectionId}`);
        return Promise.resolve("run-1");
      },
      finish: (run) => {
        calls.push(`finish ${run.id} ${run.state}`);
        return Promise.resolve();
      },
    };
    return { calls, runs };
  };

  it("records a run that succeeds", async () => {
    const { calls, runs } = recorder();
    await recordedSync({ runs, log: quiet, sync: () => Promise.resolve() }, payload, { signal });
    expect(calls).toEqual([`start ${payload.connectionId}`, "finish run-1 succeeded"]);
  });

  it("records a run that fails, and still throws, so pg-boss tries again", async () => {
    const { calls, runs } = recorder();
    await expect(
      recordedSync(
        { runs, log: quiet, sync: () => Promise.reject(new Error("api down")) },
        payload,
        { signal },
      ),
    ).rejects.toThrow("api down");
    expect(calls).toEqual([`start ${payload.connectionId}`, "finish run-1 failed"]);
  });

  it("syncs anyway when recording fails, and says so", async () => {
    const warned: string[] = [];
    let synced = 0;
    const log = { info: () => {}, warn: (msg: string) => warned.push(msg) };
    const broken: SyncRunRecorder = {
      start: () => Promise.reject(new Error("db down")),
      finish: () => Promise.reject(new Error("db down")),
    };
    const sync = () => {
      synced++;
      return Promise.resolve();
    };
    await recordedSync({ runs: broken, log, sync }, payload, { signal });
    expect(synced).toBe(1);
    expect(warned).toEqual(["could not record a sync run's start"]);
    // Started but not finished: the sync's own outcome still stands.
    const half: SyncRunRecorder = { start: () => Promise.resolve("r"), finish: broken.finish };
    await recordedSync({ runs: half, log, sync }, payload, { signal });
    expect(synced).toBe(2);
    expect(warned.at(-1)).toBe("could not record a sync run's end");
    // Nothing to record with: just the sync.
    await recordedSync({ log, sync }, payload, { signal });
    expect(synced).toBe(3);
  });
});

describe.runIf(adminUrl)("the sync job on pg-boss", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let app: Connection;
  let system: SystemDatabase;
  let systemPool: pg.Pool;
  let boss: PgBoss;
  const ws = randomUUID();
  const ok = randomUUID();
  const failing = randomUUID();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_sync_runs", { jobs: true });
    app = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    systemPool = new pg.Pool({ connectionString: db.systemUrl, max: 1 });
    await app.tenant.withWorkspace(ws, (tx) =>
      tx.insert(workspaces).values({ id: ws, name: "w", slug: `wr${ws.slice(0, 8)}` }),
    );
    boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    await startSyncs({
      boss,
      system,
      providers: [],
      log: quiet,
      runs: {
        start: (run) => startSyncRun(app.tenant, run),
        finish: (run) => finishSyncRun(app.tenant, run),
      },
      sync: async ({ connectionId }) => {
        if (connectionId === failing) throw new Error("the platform is down");
      },
    });
  }, 120_000);

  afterAll(async () => {
    await boss?.stop({ graceful: false, close: true });
    await systemPool?.end();
    await system?.close();
    await app?.close();
    await db?.drop();
  });

  it("records each run, and a failed one's retry waits as a queued job", async () => {
    const since = new Date(Date.now() - 60_000);
    await queueSync(boss, { workspaceId: ws, connectionId: ok });
    await queueSync(boss, { workspaceId: ws, connectionId: failing });
    const read = () => syncJobs(drizzle(systemPool), { workspaceId: ws, since });
    const end = Date.now() + 30_000;
    let seen = await read();
    while (seen.filter((j) => j.state === "succeeded" || j.state === "failed").length < 2) {
      if (Date.now() > end) throw new Error(`runs not recorded: ${JSON.stringify(seen)}`);
      await new Promise((r) => setTimeout(r, 200));
      seen = await read();
    }
    const byConnection = (id: string) => seen.filter((j) => j.connectionId === id);
    expect(byConnection(ok)).toEqual([
      expect.objectContaining({ workspaceId: ws, state: "succeeded" }),
    ]);
    const [done] = byConnection(ok);
    expect((done?.finishedAt as Date).getTime()).toBeGreaterThanOrEqual(
      (done?.startedAt as Date).getTime(),
    );
    // The failed run, then pg-boss's retry in a minute, waiting in the queue.
    const failed = byConnection(failing);
    expect(failed.map((j) => j.state)).toEqual(["failed", "queued"]);
  }, 60_000);
});
