// The demo load on first boot: queued only when the demo isn't loaded, run by the worker, and run
// once when two workers boot together.
import { connect, jobQueue, type Connection } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_QUEUE, demoEnabled, startDemo } from "../src/demo.ts";

const quiet = { info: () => {} };

describe("demoEnabled", () => {
  it("is on only when BACKCAST_DEMO is on, and refuses anything unclear", () => {
    expect(demoEnabled("on")).toBe(true);
    expect(demoEnabled("off")).toBe(false);
    expect(demoEnabled("")).toBe(false);
    expect(demoEnabled(undefined)).toBe(false);
    expect(() => demoEnabled("true")).toThrow(/on" or "off/);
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
        "select count(*)::int as n from pgboss.job where name = $1",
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

  it("queues nothing when the demo is already loaded", async () => {
    let loads = 0;
    await startDemo({
      boss: await worker(),
      db: conn,
      log: quiet,
      isLoaded: () => Promise.resolve(true),
      load: () => Promise.resolve(++loads),
    });
    expect(await jobs()).toBe(0);
    expect(loads).toBe(0);
    // Stop this worker, so it can't take the next test's job with this test's loader.
    await stopAll();
  });

  it("loads once when two workers boot together and the demo isn't loaded", async () => {
    let loads = 0;
    let finished = false;
    const deps = {
      db: conn,
      log: quiet,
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
  }, 30_000);
});
