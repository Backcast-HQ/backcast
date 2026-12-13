// The in-memory and Postgres rate limiters against the same suite, then what only Postgres does:
// web processes that share a database share counts, and keys are stored hashed.
import { postgresRateLimiter, systemDatabase, type SystemDatabase } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memoryRateLimiter } from "../lib/throttle.ts";
import { rateLimiterSuite } from "./rate-limiter-suite.ts";

const SECRET = "a-test-only-secret-at-least-32-characters";

rateLimiterSuite("in-memory", (spec) => memoryRateLimiter(spec));

describe.runIf(adminUrl)("Postgres", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  // Two web processes: each its own pool on the same database.
  let one: SystemDatabase;
  let two: SystemDatabase;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_rate_limits");
    one = systemDatabase(db.systemUrl, { max: 10 });
    two = systemDatabase(db.systemUrl, { max: 10 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  });

  afterAll(async () => {
    await Promise.all([one?.close(), two?.close(), admin?.end()]);
    await db?.drop();
  });

  rateLimiterSuite("Postgres", (spec) => postgresRateLimiter(one.rateLimits, spec, SECRET));

  it("shares counts between two limiters on one database", async () => {
    const spec = { scope: "shared", limit: 4, windowMs: 60_000 };
    const a = postgresRateLimiter(one.rateLimits, spec, SECRET);
    const b = postgresRateLimiter(two.rateLimits, spec, SECRET);
    expect(await a.hit("203.0.113.7", 0)).toBe(0);
    expect(await b.hit("203.0.113.7", 1)).toBe(0);
    expect(await a.hit("203.0.113.7", 2)).toBe(0);
    expect(await b.hit("203.0.113.7", 3)).toBe(0);
    expect(await a.hit("203.0.113.7", 4)).toBe(60);
    expect(await b.wait("203.0.113.7", 30_000)).toBe(30);
    // Parallel hits from both never pass the shared limit.
    const spec2 = { ...spec, scope: "shared-parallel" };
    const c = postgresRateLimiter(one.rateLimits, spec2, SECRET);
    const d = postgresRateLimiter(two.rateLimits, spec2, SECRET);
    const waits = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? c : d).hit("k", 10)),
    );
    expect(waits.filter((w) => w === 0)).toHaveLength(4);
    // A success on one forgets the key for both.
    await b.reset("203.0.113.7");
    expect(await a.hit("203.0.113.7", 5)).toBe(0);
  });

  it("keeps scopes apart, and stores an HMAC of each key, never the key", async () => {
    const email = "sam@example.com 203.0.113.9";
    const x = postgresRateLimiter(
      one.rateLimits,
      { scope: "x", limit: 1, windowMs: 60_000 },
      SECRET,
    );
    const y = postgresRateLimiter(
      one.rateLimits,
      { scope: "y", limit: 1, windowMs: 60_000 },
      SECRET,
    );
    expect(await x.hit(email, 0)).toBe(0);
    expect(await y.hit(email, 0)).toBe(0);
    const { rows } = await admin.query<{ key: string }>(
      "select key from rate_limits where key like 'x:%' or key like 'y:%' order by key",
    );
    expect(rows).toHaveLength(2);
    for (const { key } of rows) {
      expect(key).toMatch(/^[xy]:[A-Za-z0-9_-]{43}$/);
      expect(key).not.toContain("sam");
      expect(key).not.toContain("203.0.113");
    }
    // Another secret gives other keys, so its counts start afresh.
    const other = postgresRateLimiter(
      one.rateLimits,
      { scope: "x", limit: 1, windowMs: 60_000 },
      "another-test-only-secret-of-32-characters",
    );
    expect(await other.hit(email, 1)).toBe(0);
  });

  it("deletes ended windows, and only those", async () => {
    const t = postgresRateLimiter(
      one.rateLimits,
      { scope: "sweep", limit: 5, windowMs: 1000 },
      SECRET,
    );
    const now = Date.parse("2026-12-01T00:00:00Z");
    await t.hit("ended", now);
    await t.hit("open", now + 900);
    await one.rateLimits.sweep(new Date(now + 1000));
    const { rows } = await admin.query<{ n: number }>(
      "select count(*)::int as n from rate_limits where key like 'sweep:%'",
    );
    expect(rows).toEqual([{ n: 1 }]);
    expect(await t.wait("open", now + 1000)).toBe(0);
  });

  it("fails an attempt that can't get a connection in time, rather than queueing it", async () => {
    const small = systemDatabase(db.systemUrl, { max: 1, connectionTimeoutMillis: 200 });
    const spec = { scope: "timeout", limit: 5, windowMs: 60_000 };
    const t = postgresRateLimiter(small.rateLimits, spec, SECRET);
    const locker = new pg.Client({ connectionString: db.url });
    await locker.connect();
    try {
      await t.hit("held", 0);
      // Lock the key's row, so the next hit on it holds the pool's one connection while it waits.
      await locker.query("begin");
      await locker.query("select 1 from rate_limits where key like 'timeout:%' for update");
      const held = t.hit("held", 1);
      const started = Date.now();
      await expect(t.hit("other", 1)).rejects.toThrow(/timeout/i);
      expect(Date.now() - started).toBeLessThan(2_000);
      await locker.query("rollback");
      await expect(held).resolves.toBe(0);
    } finally {
      await locker.end();
      await small.close();
    }
  });

  it("is closed to the app role, which sees and writes no rows", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await expect(app.query("select 1 from rate_limits")).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query(
          "insert into rate_limits (key, window_start, expires_at, count) values ('k', now(), now() + interval '1 minute', 1)",
        ),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.end();
    }
  });
});
