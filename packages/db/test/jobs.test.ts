// The jobs schema (ADR 0008): installed by the migrate step as the owner, used by backcast_app with
// row rights only, and refused at runtime when it isn't installed.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  defineJob,
  installJobs,
  jobQueue,
  JOBS_SCHEMA,
  migrateDown,
  migrateUp,
  jobs,
  createSyncQueue,
  queueSync,
  queueBackfill,
  syncRoom,
  sendJob,
  workJob,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const echo = defineJob("test.echo", { workspaceId: z.uuid(), day: z.iso.date().optional() });
defineJob("test.partitioned", {});
defineJob("test.redo", {});
const empty = defineJob("test.empty", {});
const failing = defineJob("test.failing", {});

describe("defineJob", () => {
  it("takes ids, dates and fixed values, and nothing else", () => {
    expect(() =>
      defineJob("test.fields", {
        id: z.uuid(),
        day: z.iso.date(),
        kind: z.enum(["full", "recent"]),
        v: z.literal(1),
        maybe: z.uuid().optional(),
      }),
    ).not.toThrow();
    for (const [key, field] of [
      ["email", z.email()],
      ["name", z.string()],
      ["amount", z.number()],
      ["meta", z.object({})],
    ] as const) {
      expect(() => defineJob(`test.bad_${key}`, { [key]: field } as never), key).toThrow(
        /ADR 0008/,
      );
    }
    expect(() => defineJob("test.fields", {})).toThrow(/already defined/);
    expect(() => defineJob("Bad Name", {})).toThrow(/lowercase/);
  });
});

describe.runIf(adminUrl)("jobs", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_jobs", { jobs: true });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  });

  it("lets the app role create a queue, send a job, and work it", async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      await boss.createQueue("test.echo");
      const ws = randomUUID();
      const id = await sendJob(boss, echo, { workspaceId: ws });
      expect(id).toBeTruthy();
      const [job] = await boss.fetch("test.echo");
      expect(job?.data).toEqual({ workspaceId: ws });
      if (!job) throw new Error("no job");
      await boss.complete("test.echo", job.id);
      expect((await boss.getJobById("test.echo", job.id))?.state).toBe("completed");
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  });

  it("queues a connection's sync once, however often it's asked", async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      await createSyncQueue(boss);
      // Again, as the web app and the worker each do: no harm.
      await createSyncQueue(boss);
      const sync = { workspaceId: randomUUID(), connectionId: randomUUID() };
      const first = await queueSync(boss, sync);
      expect(first).toBeTruthy();
      expect(await queueSync(boss, sync)).toBeNull();
      const job = await boss.getJobById(jobs.syncConnection.name, first ?? "");
      expect(job?.data).toEqual(sync);
      expect(job?.singletonKey).toBe(sync.connectionId);
      // Another connection queues beside it.
      expect(await queueSync(boss, { ...sync, connectionId: randomUUID() })).toBeTruthy();
      expect(job).toMatchObject({ groupId: sync.workspaceId, groupTier: null });
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  });

  it("sends a host's number with the job, cut to leave a slot free on each running worker", async () => {
    const start = async () => {
      const boss = jobQueue(db.appUrl, { heartbeatSeconds: 1 });
      boss.on("error", () => {});
      await boss.start();
      return boss;
    };
    const [boss, other] = [await start(), await start()];
    try {
      await createSyncQueue(boss);
      const range = { from: "2026-01-01", to: "2026-01-31" };
      const tiers = async (n: number) => {
        const ids = () => ({ workspaceId: randomUUID(), connectionId: randomUUID() });
        const sent = [
          await queueSync(boss, ids(), n),
          await queueBackfill(boss, { ...ids(), ...range }, n),
        ];
        const found = sent.map((id) => boss.getJobById(jobs.syncConnection.name, id ?? ""));
        return (await Promise.all(found)).map((job) => job?.groupTier);
      };
      // No worker heard from yet: nothing over the usual two.
      expect(await syncRoom(boss)).toBe(0);
      expect(await tiers(5)).toEqual(["2", "2"]);
      expect(await tiers(1)).toEqual(["1", "1"]);

      // Polls once now, finding nothing to do that matters here, then not again in this test.
      const slots = { localConcurrency: 4, pollingIntervalSeconds: 600 };
      const work = (b: typeof boss) => workJob(b, jobs.syncConnection, async () => {}, slots);
      await work(boss);
      await vi.waitFor(async () => expect(await syncRoom(boss)).toBe(3), 20_000);
      expect(await tiers(5)).toEqual(["3", "3"]);
      await work(other);
      await vi.waitFor(async () => expect(await syncRoom(boss)).toBe(6), 20_000);
      expect(await tiers(5)).toEqual(["5", "5"]);
      // A worker that stops takes its slots with it.
      await other.stop({ graceful: true, close: true });
      expect(await syncRoom(boss)).toBe(3);
    } finally {
      await other.stop({ graceful: false, close: true });
      await boss.stop({ graceful: false, close: true });
    }
  }, 60_000);

  it("queues a backfill under the connection's sync key, never beside a waiting sync", async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      await createSyncQueue(boss);
      const ids = { workspaceId: randomUUID(), connectionId: randomUUID() };
      const range = { ...ids, from: "2026-01-01", to: "2026-03-31" };
      const id = await queueBackfill(boss, range);
      const job = await boss.getJobById(jobs.syncConnection.name, id ?? "");
      expect(job?.data).toEqual(range);
      expect(job?.singletonKey).toBe(ids.connectionId);
      // One waiting per connection: a sync or another backfill waits its turn.
      expect(await queueSync(boss, ids)).toBeNull();
      expect(await queueBackfill(boss, range)).toBeNull();
      await expect(queueBackfill(boss, { ...range, from: "2026-04-01" })).rejects.toThrow(
        /is after/,
      );
      // Only dates: anything else is refused before it reaches the jobs schema.
      await expect(
        queueBackfill(boss, { ...ids, connectionId: randomUUID(), from: "last year", to: "now" }),
      ).rejects.toThrow(/payload refused|Invalid/);
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  });

  it("gives the app role no DDL in the jobs schema", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await expect(app.query(`create table ${JOBS_SCHEMA}.sneaky (id int)`)).rejects.toMatchObject({
        code: "42501",
      });
      await expect(app.query(`drop table ${JOBS_SCHEMA}.job`)).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await app.end();
    }
  });

  it("refuses any payload that isn't a defined job's ids, however it's sent", async () => {
    const errors: unknown[] = [];
    const boss = jobQueue(db.appUrl, { onJobError: (_job, error) => errors.push(error) });
    boss.on("error", () => {});
    await boss.start();
    try {
      for (const name of ["test.echo", "test.empty", "test.failing"]) {
        if (!(await boss.getQueue(name))) await boss.createQueue(name);
      }
      const ws = randomUUID();
      const refused = [
        () => boss.createQueue("test.undefined"),
        () => boss.send("test.undefined", {}),
        () => boss.send("test.echo", { workspaceId: ws, email: "someone@example.com" }),
        () => boss.send({ name: "test.echo", data: { workspaceId: "not-a-uuid" } }),
        () => boss.sendAfter("test.echo", { workspaceId: ws, note: "x" }, {}, 60),
        () => boss.insert("test.echo", [{ data: { workspaceId: ws } }, { data: { token: "x" } }]),
        () => boss.schedule("test.echo", "0 * * * *", { workspaceId: ws, extra: 1 }),
        () => boss.publish("anything", {}),
        () => boss.update("test.echo", { workspaceId: ws, note: "x" }, { id: randomUUID() }),
        () => boss.upsert({ name: "test.echo", data: { email: "someone@example.com" } }),
        () => boss.flow([{ ref: "a", name: "test.undefined", data: { token: "x" } }]),
        () => boss.flow([{ ref: "a", name: "test.echo", data: { workspaceId: ws, note: "x" } }]),
        () => boss.send("test.echo", { workspaceId: ws }, { deadLetter: "test.undefined" }),
        () => boss.createQueue("test.echo", { deadLetter: "test.undefined" }),
        () => boss.updateQueue("test.echo", { deadLetter: "test.undefined" }),
        () => boss.complete("test.echo", randomUUID(), { note: "x" }),
        () => boss.fail("test.echo", randomUUID(), { note: "x" }),
        () => boss.work("test.undefined", async () => {}),
      ];
      for (const [i, attempt] of refused.entries()) {
        await expect(attempt(), String(i)).rejects.toThrow();
      }
      // Nothing reached the table.
      const admin = new pg.Client({ connectionString: db.url });
      await admin.connect();
      try {
        for (const table of ["job", "schedule"]) {
          const { rows } = await admin.query<{ n: number }>(
            `select count(*)::int as n from ${JOBS_SCHEMA}.${table}
             where data ? 'email' or data ? 'token' or data ? 'note' or data ? 'extra'`,
          );
          expect(rows[0]?.n, table).toBe(0);
        }
      } finally {
        await admin.end();
      }
      // And a worker gets the parsed payload.
      const seen: string[] = [];
      await workJob(boss, echo, async (payload) => {
        seen.push(payload.workspaceId);
      });
      await sendJob(boss, echo, { workspaceId: ws, day: "2026-12-07" });
      const end = Date.now() + 15_000;
      while (!seen.includes(ws) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      expect(seen).toContain(ws);

      // A job sent with no payload reaches its handler as {}.
      let got: unknown;
      await workJob(boss, empty, async (payload) => {
        got = payload;
      });
      await boss.send("test.empty");
      const until = Date.now() + 15_000;
      while (got === undefined && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      expect(got).toEqual({});

      // A failure is stored as the error's class; the message goes only to onJobError.
      await workJob(boss, failing, async () => {
        throw new TypeError("campaign Secret Sale broke");
      });
      const failed = await sendJob(boss, failing, {}, { retryLimit: 0 });
      if (!failed) throw new Error("not sent");
      let stored: unknown;
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const job = await boss.getJobById("test.failing", failed);
        if (job?.state === "failed") {
          stored = job.output;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(JSON.stringify(stored)).toContain("TypeError");
      expect(JSON.stringify(stored)).not.toContain("Secret Sale");
      expect(String(errors[0])).toContain("Secret Sale");
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  }, 30_000);

  it("refuses partitioned queues, which need DDL", async () => {
    const boss = jobQueue(db.appUrl);
    await expect(boss.createQueue("test.partitioned", { partition: true })).rejects.toThrow(/DDL/);
  });

  it("installs again without harm", async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      if (!(await boss.getQueue("test.echo"))) await boss.createQueue("test.echo");
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
    await installJobs(db.url);
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ n: number }>(
        `select count(*)::int as n from ${JOBS_SCHEMA}.queue where name = 'test.echo'`,
      );
      expect(rows[0]?.n).toBe(1);
    } finally {
      await admin.end();
    }
  });

  it("survives migrating down to nothing and up again, still usable by the app role", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await migrateDown(admin, null);
      await migrateUp(admin);
    } finally {
      await admin.end();
    }
    await installJobs(db.url);
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      if (!(await boss.getQueue("test.redo"))) await boss.createQueue("test.redo");
      expect(await boss.send("test.redo", {})).toBeTruthy();
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  }, 120_000);

  it("grants tables the owner creates later, without another install", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query(`create table ${JOBS_SCHEMA}.later (id int)`);
    } finally {
      await admin.end();
    }
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await app.query(`insert into ${JOBS_SCHEMA}.later values (1)`);
    } finally {
      await app.end();
    }
  });

  it("refuses to start where the migrate step hasn't installed the schema", async () => {
    const bare = await migratedDatabase("backcast_jobs_bare");
    const boss = jobQueue(bare.appUrl);
    boss.on("error", () => {});
    try {
      await expect(boss.start()).rejects.toThrow();
    } finally {
      await boss.stop({ graceful: false, close: true }).catch(() => {});
      await bare.drop();
    }
  });
});
