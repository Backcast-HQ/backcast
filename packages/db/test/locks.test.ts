// Advisory locks against a real database. Two lock objects stand for two app processes.
import { randomBytes } from "node:crypto";
import { createLogger } from "@backcast/core";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { advisoryLock, type AdvisoryLock } from "../src/index.ts";
import { adminUrl } from "./support.ts";

// A key of this test's own, so a parallel test run can't hold it.
const KEY = 0x7465_7374_0001;

describe.runIf(adminUrl)("advisoryLock", () => {
  const opened: AdvisoryLock[] = [];
  const lines: string[] = [];
  const log = createLogger({ write: (line) => lines.push(line) });
  const open = (timeoutMs?: number, url = adminUrl ?? "") => {
    const lock = advisoryLock(url, KEY, timeoutMs ? { timeoutMs, log } : { log });
    opened.push(lock);
    return lock;
  };
  /** How many sessions are waiting for this test's key, not yet granted it. */
  const waitingOnKey = async (): Promise<number> => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ n: string }>(
        `select count(*) as n from pg_locks
          where locktype = 'advisory' and not granted
            and ((classid::bigint << 32) | objid::bigint) = $1`,
        [KEY],
      );
      return Number(rows[0]?.n ?? 0);
    } finally {
      await admin.end();
    }
  };
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((l) => l.close()));
  });

  it("runs one holder at a time, across processes and within one", async () => {
    const events: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const aHolds = new Promise<void>((resolve) => (started = resolve));
    const a = open();
    const b = open();
    const first = a.run(async () => {
      events.push("a starts");
      started();
      await held;
      events.push("a ends");
    });
    try {
      // Wait until a holds the lock: a fixed pause lost the race on a busy CI runner.
      await aHolds;
      const second = b.run(async () => void events.push("b runs"));
      const third = a.run(async () => void events.push("a again"));
      await new Promise((r) => setTimeout(r, 200));
      expect(events).toEqual(["a starts"]);
      release();
      await Promise.all([first, second, third]);
    } finally {
      // A failure above still lets the lock go, so the next tests don't wait on it.
      release();
    }
    expect(events.slice(0, 2)).toEqual(["a starts", "a ends"]);
    expect(events.slice(2).sort()).toEqual(["a again", "b runs"]);
  });

  it("releases the lock when the work throws", async () => {
    const a = open();
    await expect(a.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(open(500).run(async () => "free")).resolves.toBe("free");
  });

  it("gives up after the timeout instead of waiting forever", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const holds = new Promise<void>((resolve) => (started = resolve));
    const first = open().run(async () => {
      started();
      await held;
    });
    try {
      await holds;
      await expect(open(200).run(async () => "late")).rejects.toMatchObject({ code: "55P03" });
    } finally {
      release();
    }
    await first;
  });

  it("notices when the lock's connection is lost, and logs it, without crashing", async () => {
    lines.length = 0;
    const lock = await open().acquire();
    expect(lock.held).toBe(true);
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      const { rowCount } = await admin.query(
        `select pg_terminate_backend(pid) from pg_locks
          where locktype = 'advisory' and granted
            and ((classid::bigint << 32) | objid::bigint) = $1`,
        [KEY],
      );
      expect(rowCount).toBe(1);
    } finally {
      await admin.end();
    }
    await expect.poll(() => lock.held).toBe(false);
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([
      expect.objectContaining({
        level: "warn",
        msg: expect.stringContaining("ended while held"),
        key: String(KEY),
        code: "57P01",
      }),
    ]);
    // Postgres let the lock go with the session, and releasing again is harmless.
    await expect(open(500).run(async () => "free")).resolves.toBe("free");
    await lock.release();
  });

  it("logs an idle lock connection that ends, and takes the lock on a new one", async () => {
    lines.length = 0;
    // Its own application_name, so ending its sessions can't touch another test file's.
    const name = `locks_idle_${randomBytes(4).toString("hex")}`;
    const url = new URL(adminUrl ?? "");
    url.searchParams.set("application_name", name);
    const lock = open(undefined, url.toString());
    expect(await lock.run(async () => "first")).toBe("first");
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      const { rowCount } = await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1",
        [name],
      );
      expect(rowCount).toBe(1);
    } finally {
      await admin.end();
    }
    await expect.poll(() => lines.length).toBe(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      level: "warn",
      pool: "advisory-lock",
      code: "57P01",
    });
    expect(await lock.run(async () => "again")).toBe("again");
  });

  it("in shared mode, lets holders run together and keeps the exclusive holder apart", async () => {
    const shared = advisoryLock(adminUrl ?? "", KEY, { shared: true, connections: 3 });
    opened.push(shared);
    const events: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const one = shared.run(async () => {
      events.push("shared 1");
      await held;
    });
    const two = shared.run(async () => {
      events.push("shared 2");
      await held;
    });
    await expect.poll(() => events.length).toBe(2);
    // The exclusive holder waits for both, and a shared request after it waits behind it.
    try {
      const alone = open().run(async () => void events.push("alone"));
      // Wait until Postgres has the exclusive request queued: a fixed pause lost the race on a
      // busy CI runner.
      await expect.poll(waitingOnKey).toBe(1);
      const late = shared.run(async () => void events.push("shared late"));
      await new Promise((r) => setTimeout(r, 200));
      expect(events.sort()).toEqual(["shared 1", "shared 2"]);
      release();
      await Promise.all([one, two, alone, late]);
    } finally {
      release();
    }
    expect(events.slice(2)).toEqual(["alone", "shared late"]);
  });

  it("tryRun never waits: it skips while shared holders run, and never holds them up", async () => {
    const shared = advisoryLock(adminUrl ?? "", KEY, { shared: true, connections: 2 });
    opened.push(shared);
    const alone = open();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = false;
    const one = shared.run(async () => {
      started = true;
      await held;
    });
    await expect.poll(() => started).toBe(true);
    let ran = false;
    expect(await alone.tryRun(async () => void (ran = true))).toEqual({ ran: false });
    expect(ran).toBe(false);
    // Nothing queued: a second shared holder gets in at once.
    const at = Date.now();
    await shared.run(async () => {});
    expect(Date.now() - at).toBeLessThan(2_000);
    release();
    await one;
    expect(await alone.tryRun(async () => "dropped")).toEqual({ ran: true, value: "dropped" });
  });

  it("refuses a key Postgres can't take exactly", () => {
    expect(() => advisoryLock(adminUrl ?? "", 2 ** 60)).toThrow(/safe integer/);
  });
});
