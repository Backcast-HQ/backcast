// An idle connection that Postgres ends (a restart, a failover, a proxy closing it) is logged and
// replaced, never an uncaught error that takes web or the worker down.
import { randomUUID } from "node:crypto";
import { createLogger } from "@backcast/core";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, systemDatabase } from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("pools", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  const lines: string[] = [];
  const log = createLogger({ write: (line) => lines.push(line) });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_pool");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  });

  afterAll(async () => {
    await admin?.end();
    await db?.drop();
  });

  /** Ends every session the role has on this database, as a Postgres restart would. */
  const endSessions = async (role: string) => {
    const { rows } = await admin.query<{ ended: boolean }>(
      `select pg_terminate_backend(pid) as ended from pg_stat_activity
        where datname = current_database() and usename = $1`,
      [role],
    );
    expect(rows.length).toBeGreaterThan(0);
  };

  it("logs an app connection that ends while idle, and the next query gets a new one", async () => {
    lines.length = 0;
    const conn = connect(db.appUrl, { max: 2, log });
    try {
      const one = () =>
        conn.tenant.withWorkspace(randomUUID(), (tx) => tx.execute(sql`select 1 as one`));
      await one();
      await endSessions("backcast_app");
      await expect.poll(() => lines.length).toBeGreaterThan(0);
      const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
      expect(entry).toMatchObject({ level: "warn", pool: "app", code: "57P01" });
      // The connection string, and with it the password, never reaches the log.
      expect(lines.join("\n")).not.toContain(new URL(db.appUrl).password);
      expect((await one()).rows).toEqual([{ one: 1 }]);
    } finally {
      await conn.close();
    }
  });

  it("logs a system connection that ends while idle, and the next query gets a new one", async () => {
    lines.length = 0;
    const system = systemDatabase(db.systemUrl, { log });
    try {
      await system.workspaceIds();
      await endSessions("backcast_system");
      await expect.poll(() => lines.length).toBeGreaterThan(0);
      expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ pool: "system", code: "57P01" });
      expect(lines.join("\n")).not.toContain(new URL(db.systemUrl).password);
      expect(await system.workspaceIds()).toEqual([]);
    } finally {
      await system.close();
    }
  });
});
