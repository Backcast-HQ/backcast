// Drizzle spike (ADR 0005): RLS session settings and raw warehouse SQL through
// Drizzle, connected as a role without BYPASSRLS. Builds a throwaway schema and role per run.
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { integer, pgSchema, text, uuid } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, postgresError, type Connection } from "../src/index.ts";
import { adminUrl, urlForRole } from "./support.ts";

const suffix = randomBytes(4).toString("hex");
const schemaName = `spike_${suffix}`;
const role = `spike_app_${suffix}`;
const password = randomBytes(12).toString("hex");

const s = pgSchema(schemaName);
const items = s.table("items", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  workspaceId: uuid("workspace_id").notNull(),
  name: text("name").notNull(),
});

/** The Postgres error a promise rejects with, unwrapped from Drizzle's wrapper. */
async function pgFailure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  return postgresError(error);
}

const A = randomUUID();
const B = randomUUID();

const setupSql = `
  create schema ${schemaName};
  create role ${role} login password '${password}';
  grant usage on schema ${schemaName} to ${role};

  create table ${schemaName}.items (
    id integer generated always as identity primary key,
    workspace_id uuid not null,
    name text not null
  );
  alter table ${schemaName}.items enable row level security;
  alter table ${schemaName}.items force row level security;
  create policy workspace_isolation on ${schemaName}.items
    using (workspace_id = current_setting('app.workspace_id', true)::uuid)
    with check (workspace_id = current_setting('app.workspace_id', true)::uuid);
  grant select, insert, update, delete on ${schemaName}.items to ${role};

  create table ${schemaName}.facts (
    workspace_id uuid not null,
    date date not null,
    connection text not null,
    amount numeric(20, 6) not null,
    currency char(3) not null
  ) partition by range (date);
  create table ${schemaName}.facts_2026_11 partition of ${schemaName}.facts
    for values from ('2026-11-01') to ('2026-12-01');
  create table ${schemaName}.facts_2026_12 partition of ${schemaName}.facts
    for values from ('2026-12-01') to ('2027-01-01');
  alter table ${schemaName}.facts enable row level security;
  alter table ${schemaName}.facts force row level security;
  create policy workspace_isolation on ${schemaName}.facts
    using (workspace_id = current_setting('app.workspace_id', true)::uuid)
    with check (workspace_id = current_setting('app.workspace_id', true)::uuid);
  grant select, insert, delete on ${schemaName}.facts to ${role};
`;

describe.runIf(adminUrl)("TenantDatabase on Drizzle with RLS", () => {
  let admin: pg.Client;
  let conn: Connection;
  let rawPool: pg.Pool;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(setupSql);
    // Rows for two workspaces, inserted as the superuser.
    await admin.query(
      `insert into ${schemaName}.items (workspace_id, name) values ($1, 'a1'), ($1, 'a2'), ($2, 'b1')`,
      [A, B],
    );
    conn = connect(urlForRole(role, password), { max: 5 });
    rawPool = new pg.Pool({ connectionString: urlForRole(role, password), max: 1 });
  });

  afterAll(async () => {
    await conn?.close();
    await rawPool?.end();
    await admin?.query(`drop schema if exists ${schemaName} cascade`);
    await admin?.query(`drop owned by ${role}; drop role if exists ${role}`);
    await admin?.end();
  });

  it("sees only the current workspace's rows", async () => {
    const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(items));
    expect(rows.map((r) => r.name).sort()).toEqual(["a1", "a2"]);
  });

  it("sees nothing when no workspace is set", async () => {
    const db = drizzle(rawPool);
    expect(await db.select().from(items)).toEqual([]);
  });

  it("does not leak the setting to the next use of a pooled connection", async () => {
    const pool = new pg.Pool({ connectionString: urlForRole(role, password), max: 1 });
    try {
      const scoped = connect(urlForRole(role, password), { max: 1 });
      await scoped.tenant.withWorkspace(A, (tx) => tx.select().from(items));
      await scoped.close();
      const db = drizzle(pool);
      const { rows } = await db.execute<{ v: string | null }>(
        sql`select current_setting('app.workspace_id', true) as v`,
      );
      expect(rows[0]?.v ?? "").toBe("");
      expect(await db.select().from(items)).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("keeps concurrent transactions for different workspaces apart", async () => {
    const runs = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? A : B));
    const results = await Promise.all(
      runs.map((ws) =>
        conn.tenant.withWorkspace(ws, async (tx) => {
          await tx.execute(sql`select pg_sleep(0.01)`);
          const rows = await tx.select().from(items);
          return { ws, workspaces: new Set(rows.map((r) => r.workspaceId)) };
        }),
      ),
    );
    for (const { ws, workspaces } of results) expect([...workspaces]).toEqual([ws]);
  });

  it("rejects writes into another workspace", async () => {
    const failure = await pgFailure(
      conn.tenant.withWorkspace(A, (tx) => tx.insert(items).values({ workspaceId: B, name: "x" })),
    );
    expect(failure?.code).toBe("42501");
    expect(failure?.message).toMatch(/row-level security/);
  });

  it("rejects an id that is not a UUID before touching the database", async () => {
    await expect(conn.tenant.withWorkspace("1 or 1=1", async () => 0)).rejects.toThrow(/UUID/);
  });

  it("runs raw warehouse SQL: delete-and-insert restatement with exact numerics", async () => {
    const t = sql.identifier;
    const facts = sql`${t(schemaName)}.${t("facts")}`;
    const load = (rows: [string, string][]) =>
      conn.tenant.withWorkspace(A, async (tx) => {
        await tx.execute(
          sql`delete from ${facts} where connection = 'c1' and date between '2026-11-28' and '2026-12-02'`,
        );
        for (const [date, amount] of rows) {
          await tx.execute(
            sql`insert into ${facts} values (${A}, ${date}, 'c1', ${amount}, 'USD')`,
          );
        }
      });
    await load([
      ["2026-11-30", "0.1"],
      ["2026-12-01", "0.2"],
    ]);
    // A retried or restated run replaces the window instead of adding to it.
    await load([
      ["2026-11-30", "0.1"],
      ["2026-12-01", "1234567.891234"],
    ]);
    const { rows } = await conn.tenant.withWorkspace(A, (tx) =>
      tx.execute<{ total: string; n: string }>(
        sql`select sum(amount) as total, count(*) as n from ${facts}`,
      ),
    );
    // numeric comes back as a string: exact, never a float.
    expect(rows[0]).toEqual({ total: "1234567.991234", n: "2" });

    const other = await conn.tenant.withWorkspace(B, (tx) =>
      tx.execute<{ n: string }>(sql`select count(*) as n from ${facts}`),
    );
    expect(other.rows[0]?.n).toBe("0");
  });

  it("cannot bypass the parent's policy by naming a partition", async () => {
    const failure = await pgFailure(
      conn.tenant.withWorkspace(B, (tx) =>
        tx.execute(sql`select * from ${sql.identifier(schemaName)}.facts_2026_12`),
      ),
    );
    expect(failure?.code).toBe("42501");
    expect(failure?.message).toMatch(/permission denied/);
  });
});
