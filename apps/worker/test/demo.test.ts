// The demo load on first boot: queued only when the demo isn't loaded, run by the worker, run once
// when two workers boot together, and loaded once when a retry overlaps a load still running.
import {
  advisoryLock,
  connect,
  DEMO_LOAD_LOCK_KEY,
  jobQueue,
  type Connection,
  type HeldLock,
} from "@backcast/db";
import { DEMO_WORKSPACE, demoLoaded, loadDemo } from "@backcast/demo";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEMO_QUEUE,
  DEMO_QUEUE_OPTIONS,
  demoEnabled,
  runDemoLoad,
  startDemo,
} from "../src/demo.ts";

const quiet = { info: () => {} };
const held: HeldLock = { held: true, release: () => Promise.resolve() };
/** A lock that's always free: for tests where only one attempt runs. */
const noLock = { run: <T>(fn: (lock: HeldLock) => Promise<T>) => fn(held) };
/** A lock in memory: attempts take turns, as they do on the advisory lock. */
const memoryLock = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run: <T>(fn: (lock: HeldLock) => Promise<T>): Promise<T> => {
      const turn = tail.then(() => fn(held));
      tail = turn.catch(() => {});
      return turn;
    },
  };
};
const notAborted = () => new AbortController().signal;
const noDb = {} as Connection;

describe("demoEnabled", () => {
  it("is on only when BACKCAST_DEMO is on, and refuses anything unclear", () => {
    expect(demoEnabled("on")).toBe(true);
    expect(demoEnabled("off")).toBe(false);
    expect(demoEnabled("")).toBe(false);
    expect(demoEnabled(undefined)).toBe(false);
    expect(() => demoEnabled("true")).toThrow(/on" or "off/);
  });
});

describe("DEMO_QUEUE_OPTIONS", () => {
  it("keeps a running load alive by heartbeat, with an expiry far past any real load", () => {
    expect(DEMO_QUEUE_OPTIONS.heartbeatSeconds).toBeGreaterThanOrEqual(10);
    expect(DEMO_QUEUE_OPTIONS.heartbeatSeconds).toBeLessThanOrEqual(2 * 60);
    // CI's quick-start check gives the load five minutes; the expiry is many times that.
    expect(DEMO_QUEUE_OPTIONS.expireInSeconds).toBeGreaterThanOrEqual(6 * 5 * 60);
  });
});

describe("runDemoLoad", () => {
  it("loads when the demo isn't loaded, handing the load the job's signal", async () => {
    const signal = notAborted();
    const seen: AbortSignal[] = [];
    const lines: string[] = [];
    await runDemoLoad(
      {
        db: noDb,
        log: { info: (msg) => lines.push(msg) },
        lock: noLock,
        isLoaded: () => Promise.resolve(false),
        load: (_db, opts) => {
          seen.push(opts.signal);
          return Promise.resolve(7);
        },
      },
      signal,
    );
    expect(seen).toEqual([signal]);
    expect(lines).toEqual(["loading the demo workspace", "demo workspace loaded"]);
  });

  it("does nothing when an earlier attempt already loaded the demo", async () => {
    let loads = 0;
    await runDemoLoad(
      {
        db: noDb,
        log: quiet,
        lock: noLock,
        isLoaded: () => Promise.resolve(true),
        load: () => Promise.resolve(++loads),
      },
      notAborted(),
    );
    expect(loads).toBe(0);
  });

  it("doesn't start a load once its job has been given up on", async () => {
    const given = new AbortController();
    given.abort(new Error("job expired"));
    let loads = 0;
    await expect(
      runDemoLoad(
        {
          db: noDb,
          log: quiet,
          lock: noLock,
          isLoaded: () => Promise.resolve(false),
          load: () => Promise.resolve(++loads),
        },
        given.signal,
      ),
    ).rejects.toThrow("job expired");
    expect(loads).toBe(0);
  });

  it("makes a retry wait for the load still running, then find it loaded", async () => {
    let loaded = false;
    let loads = 0;
    let release = () => {};
    const deps = {
      db: noDb,
      log: quiet,
      lock: memoryLock(),
      isLoaded: () => Promise.resolve(loaded),
      load: async () => {
        loads++;
        await new Promise<void>((r) => (release = r));
        loaded = true;
        return 1;
      },
    };
    const first = runDemoLoad(deps, notAborted());
    const retry = runDemoLoad(deps, notAborted());
    await new Promise((r) => setTimeout(r, 50));
    expect(loads).toBe(1);
    release();
    await Promise.all([first, retry]);
    expect(loads).toBe(1);
  });

  it("lets a retry load when the attempt before it failed", async () => {
    let loads = 0;
    const deps = {
      db: noDb,
      log: quiet,
      lock: memoryLock(),
      isLoaded: () => Promise.resolve(false),
      load: () => (++loads === 1 ? Promise.reject(new Error("cut off")) : Promise.resolve(1)),
    };
    await expect(runDemoLoad(deps, notAborted())).rejects.toThrow("cut off");
    await runDemoLoad(deps, notAborted());
    expect(loads).toBe(2);
  });
});

describe.runIf(adminUrl)("startDemo", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const bosses: PgBoss[] = [];

  const worker = async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    bosses.push(boss);
    return boss;
  };
  const jobs = async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ n: number }>(
        // A canceled job is gone; the spelling is pg-boss's state name.
        "select count(*)::int as n from pgboss.job where name = $1 and state <> 'cancelled'", // us-english-ignore
        [DEMO_QUEUE],
      );
      return rows[0]?.n ?? 0;
    } finally {
      await admin.end();
    }
  };
  const until = async (done: () => boolean, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!done()) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_demo", { jobs: true });
    conn = connect(db.appUrl, { max: 2 });
  }, 120_000);

  const stopAll = async () => {
    for (const boss of bosses.splice(0)) await boss.stop({ graceful: false, close: true });
  };

  afterAll(async () => {
    await stopAll();
    await conn?.close();
    await db?.drop();
  });

  const admin = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) => {
    const client = new pg.Client({ connectionString: db.url });
    await client.connect();
    try {
      return (await client.query<T>(text, values)).rows;
    } finally {
      await client.end();
    }
  };

  it("queues nothing when the demo is already loaded, and brings an older queue up to date", async () => {
    const boss = await worker();
    // As an earlier version left it: a five-minute expiry and no heartbeat.
    await boss.createQueue(DEMO_QUEUE, { policy: "exclusive", expireInSeconds: 5 * 60 });
    // And a job it queued, with that expiry: canceled, so it never runs under the old options.
    const old = await boss.send(DEMO_QUEUE, {});
    expect(old).not.toBeNull();
    let loads = 0;
    await startDemo({
      boss,
      db: conn,
      log: quiet,
      lock: noLock,
      isLoaded: () => Promise.resolve(true),
      load: () => Promise.resolve(++loads),
    });
    expect(await jobs()).toBe(0);
    expect(loads).toBe(0);
    const [queue] = await admin<{ expire: number; heartbeat: number | null }>(
      "select expire_seconds as expire, heartbeat_seconds as heartbeat from pgboss.queue where name = $1",
      [DEMO_QUEUE],
    );
    expect(queue).toEqual({
      expire: DEMO_QUEUE_OPTIONS.expireInSeconds,
      heartbeat: DEMO_QUEUE_OPTIONS.heartbeatSeconds,
    });
    // Stop this worker, so it can't take the next test's job with this test's loader.
    await stopAll();
  });

  it("loads once when two workers boot together and the demo isn't loaded", async () => {
    let loads = 0;
    let finished = false;
    const deps = {
      db: conn,
      log: quiet,
      lock: noLock,
      isLoaded: () => Promise.resolve(false),
      load: async () => {
        loads++;
        await new Promise((r) => setTimeout(r, 1000));
        finished = true;
        return 1;
      },
    };
    const [a, b] = await Promise.all([worker(), worker()]);
    await Promise.all([startDemo({ ...deps, boss: a }), startDemo({ ...deps, boss: b })]);
    await until(() => finished);
    // Give the other worker time to fetch a second job, if there were one.
    await new Promise((r) => setTimeout(r, 3000));
    expect(loads).toBe(1);
    expect(await jobs()).toBe(1);
    await stopAll();
  }, 30_000);

  it("leaves one complete demo workspace when a retry overlaps a load still running", async () => {
    // Two workers' locks, as when pg-boss gives up on a slow load and another worker takes the
    // retry while the first attempt is still loading.
    const locks = [0, 1].map(() =>
      advisoryLock(db.appUrl, DEMO_LOAD_LOCK_KEY, { timeoutMs: 600_000 }),
    );
    const lines: string[] = [];
    let loads = 0;
    const attempt = (lock: (typeof locks)[number]) =>
      runDemoLoad(
        {
          db: conn,
          log: { info: (msg) => lines.push(msg) },
          lock,
          isLoaded: demoLoaded,
          load: (c, opts) => {
            loads++;
            return loadDemo(c, opts);
          },
        },
        notAborted(),
      );
    try {
      const [a, b] = locks as [(typeof locks)[number], (typeof locks)[number]];
      const first = attempt(a);
      await until(() => lines.includes("loading the demo workspace"));
      const retry = attempt(b);
      await Promise.all([first, retry]);
    } finally {
      await Promise.all(locks.map((l) => l.close()));
    }
    expect(loads).toBe(1);
    expect(lines.filter((l) => l === "demo workspace loaded")).toHaveLength(1);
    expect(lines).toContain("demo workspace already loaded by an earlier attempt");
    expect(await demoLoaded(conn)).toBe(true);
    const [counts] = await admin<{
      workspaces: number;
      orders: number;
      distinctOrders: number;
      efforts: number;
      links: number;
    }>(
      `select
         (select count(*)::int from workspaces where slug = $2) as workspaces,
         (select count(*)::int from wh.shopify_orders where workspace_id = $1) as orders,
         (select count(distinct order_id)::int from wh.shopify_orders where workspace_id = $1)
           as "distinctOrders",
         (select count(*)::int from efforts where workspace_id = $1) as efforts,
         (select count(*)::int from effort_links where workspace_id = $1) as links`,
      [DEMO_WORKSPACE.id, DEMO_WORKSPACE.slug],
    );
    expect(counts?.workspaces).toBe(1);
    expect(counts?.orders).toBeGreaterThan(0);
    expect(counts?.orders).toBe(counts?.distinctOrders);
    expect(counts?.efforts).toBeGreaterThan(0);
    expect(counts?.efforts).toBe(counts?.links);
  }, 600_000);
});
