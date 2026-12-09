import { randomBytes } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allTables, ensureRoles, loadMigrations, migrateDown, migrateUp } from "../src/index.ts";
import { adminUrl, freshDatabase } from "./support.ts";

// Every schema the migrations write to. Partitions are left out: they come and go with the data.
const SCHEMAS = ["public", "raw", "wh"];

/** Tables as schema.name, without the migrations ledger or partitions. */
async function publicTables(c: pg.Client): Promise<string[]> {
  const { rows } = await c.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = any($1) and c.relkind in ('r', 'p') and not c.relispartition
       and c.relname <> 'schema_migrations'
     order by 1`,
    [SCHEMAS],
  );
  return rows.map((r) => r.name);
}

const qualified = (table: PgTable) => {
  const config = getTableConfig(table);
  return `${config.schema ?? "public"}.${config.name}`;
};

describe.runIf(adminUrl)("migrations", () => {
  let db: { url: string; drop: () => Promise<void> };
  let c: pg.Client;

  beforeAll(async () => {
    db = await freshDatabase("backcast_migrations");
    c = new pg.Client({ connectionString: db.url });
    await c.connect();
    await ensureRoles(c);
  });

  afterAll(async () => {
    await c?.end();
    await db?.drop();
  });

  it("ensureRoles survives running in several sessions at once", async () => {
    const sessions = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const s = new pg.Client({ connectionString: db.url });
        await s.connect();
        return s;
      }),
    );
    try {
      await Promise.all(sessions.map((s) => ensureRoles(s, { app: "test-only-app-password" })));
    } finally {
      await Promise.all(sessions.map((s) => s.end()));
    }
  });

  it("every migration has an up and a down", () => {
    for (const m of loadMigrations()) {
      expect(m.up.trim(), `${m.id} up.sql`).not.toBe("");
      expect(m.down.trim(), `${m.id} down.sql`).not.toBe("");
    }
  });

  it("applies up, reverts down to nothing, and applies up again", async () => {
    const all = loadMigrations().map((m) => m.id);
    expect(await migrateUp(c)).toEqual(all);
    expect(await migrateUp(c)).toEqual([]);
    expect((await publicTables(c)).length).toBeGreaterThan(0);

    expect(await migrateDown(c)).toEqual([...all].reverse());
    expect(await publicTables(c)).toEqual([]);

    expect(await migrateUp(c)).toEqual(all);
  });

  it("0024 marks efforts merged before it as merged", async () => {
    await migrateDown(c, "0023_shopify_redactions");
    const ws = "00000000-0000-4000-8000-000000000001";
    const brand = "00000000-0000-4000-8000-000000000002";
    const conn = "00000000-0000-4000-8000-000000000003";
    const [merged, single] = [
      "00000000-0000-4000-8000-000000000004",
      "00000000-0000-4000-8000-000000000005",
    ];
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0022')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'meta-ads', 'act_1', 'a')`,
      [ws, conn, brand],
    );
    for (const id of [merged, single]) {
      await c.query(
        `insert into efforts (workspace_id, id, brand_id, name, channel, origin)
         values ($1, $2, $3, 'e', 'paid_social', 'discovered')`,
        [ws, id, brand],
      );
    }
    for (const [external, effort] of [
      ["1", merged],
      ["2", merged],
      ["3", single],
    ]) {
      await c.query(
        `insert into effort_links (workspace_id, brand_id, connection_id, object_type, external_id, effort_id)
         values ($1, $2, $3, 'ad_campaign', $4, $5)`,
        [ws, brand, conn, external, effort],
      );
    }
    expect(await migrateUp(c)).toContain("0024_effort_merged");
    const { rows } = await c.query<{ id: string; merged: boolean }>(
      "select id, merged from efforts order by id",
    );
    expect(rows).toEqual([
      { id: merged, merged: true },
      { id: single, merged: false },
    ]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0031 keeps a stream's last error as a fixed code with its time, and reverts", async () => {
    const ws = "00000000-0000-4000-8000-000000000011";
    const brand = "00000000-0000-4000-8000-000000000012";
    const conn = "00000000-0000-4000-8000-000000000013";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0031')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'meta-ads', 'act_1', 'a')`,
      [ws, conn, brand],
    );
    const insert = (stream: string, error: string | null, at: string | null) =>
      c.query(
        `insert into sync_state (workspace_id, connection_id, stream, last_error, last_error_at)
         values ($1, $2, $3, $4, $5)`,
        [ws, conn, stream, error, at],
      );
    try {
      await insert("ok", null, null);
      await insert("failed", "access_denied", "2026-12-01T00:00:00Z");
      // Free text, such as a platform's message, is refused, as is a code without its time.
      await expect(
        insert("text", "Error: token abc123 rejected", "2026-12-01T00:00:00Z"),
      ).rejects.toThrow(/check constraint/);
      await expect(insert("untimed", "held", null)).rejects.toThrow(/sync_state_last_error_at/);

      const down = loadMigrations().find((m) => m.id === "0031_sync_errors");
      if (!down) throw new Error("0031_sync_errors is missing");
      await c.query(down.down);
      const { rows } = await c.query<{ name: string }>(
        `select attname as name from pg_attribute
         where attrelid = 'sync_state'::regclass and attname like 'last_error%' and not attisdropped`,
      );
      expect(rows).toEqual([]);
      await c.query(down.up);
    } finally {
      await c.query("delete from workspaces where id = $1", [ws]);
    }
  });

  it("0033 keeps a removed connection off, and its down deletes removed connections", async () => {
    const ws = "00000000-0000-4000-8000-000000000021";
    const brand = "00000000-0000-4000-8000-000000000022";
    const [live, removed] = [
      "00000000-0000-4000-8000-000000000023",
      "00000000-0000-4000-8000-000000000024",
    ];
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0033')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const insert = (id: string, account: string, removedAt: string | null, on: boolean) =>
      c.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name,
           enabled, in_reports, removed_at)
         values ($1, $2, $3, 'meta-ads', $4, 'a', $5, $5, $6)`,
        [ws, id, brand, account, on, removedAt],
      );
    await insert(live, "act_1", null, true);
    await insert(removed, "act_2", new Date().toISOString(), false);
    // A removed connection never loads data or answers a query again.
    await expect(
      c.query("update connections set in_reports = true where id = $1", [removed]),
    ).rejects.toThrow(/connections_removed_off/);
    const migration = loadMigrations().find((m) => m.id === "0033_connection_removed");
    if (!migration) throw new Error("0033_connection_removed is missing");
    await c.query(migration.down);
    const { rows } = await c.query<{ id: string }>(
      "select id from connections where workspace_id = $1",
      [ws],
    );
    expect(rows).toEqual([{ id: live }]);
    await c.query(migration.up);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0030 adds connection alerts, on for every member, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0030");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000030";
    const user = "00000000-0000-4000-8000-000000000031";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0030')", [ws]);
    await c.query("insert into users (id, email) values ($1, 'm0030@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    expect(await migrateUp(c)).toContain("0030_connection_alerts");
    const { rows } = await c.query<{ connection_alerts: boolean }>(
      "select connection_alerts from memberships where user_id = $1",
      [user],
    );
    expect(rows).toEqual([{ connection_alerts: true }]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.connection_alerts");
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'memberships' and column_name = 'connection_alerts'",
    );
    expect(columns).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);
    await migrateUp(c);
  });

  it("matches the Drizzle schema: same tables, columns, types and nullability", async () => {
    const tables = Object.values(allTables) as PgTable[];
    expect(await publicTables(c)).toEqual(tables.map(qualified).sort());

    for (const table of tables) {
      const config = getTableConfig(table);
      const { rows } = await c.query<{ name: string; type: string; not_null: boolean }>(
        `select attname as name, format_type(atttypid, atttypmod) as type, attnotnull as not_null
         from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped
         order by attname`,
        [qualified(table)],
      );
      const expected = config.columns
        .map((col) => ({
          name: col.name,
          // Postgres writes numeric(20,6) where Drizzle writes numeric(20, 6).
          type: col
            .getSQLType()
            .replace(/^char\(/, "character(")
            .replaceAll(", ", ","),
          not_null: col.notNull,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      expect(rows, config.name).toEqual(expected);
    }
  });

  it("enables and forces row level security on every table", async () => {
    const { rows } = await c.query<{ name: string; rls: boolean; forced: boolean }>(
      `select relname as name, relrowsecurity as rls, relforcerowsecurity as forced
       from pg_class
       where relnamespace = any(select oid from pg_namespace where nspname = any($1))
         and relkind in ('r', 'p') and relname <> 'schema_migrations'`,
      [SCHEMAS],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r, r.name).toMatchObject({ rls: true, forced: true });
  });

  it("gives every RLS table a system_all policy for backcast_system, and opens none to everyone", async () => {
    const { rows } = await c.query<{
      name: string;
      policy: string;
      roles: string[];
      permissive: boolean;
      cmd: string;
      using: string | null;
      check: string | null;
    }>(
      `select c.oid::regclass::text as name, p.polname as policy,
         array(select coalesce(r.rolname::text, 'public') from unnest(p.polroles) u(oid)
               left join pg_roles r on r.oid = u.oid order by 1) as roles,
         p.polpermissive as permissive, p.polcmd::text as cmd,
         pg_get_expr(p.polqual, p.polrelid) as using,
         pg_get_expr(p.polwithcheck, p.polrelid) as check
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       left join pg_policy p on p.polrelid = c.oid
       where n.nspname = any($1) and c.relkind in ('r', 'p') and c.relrowsecurity
         and not c.relispartition`,
      [SCHEMAS],
    );
    const tables = [...new Set(rows.map((r) => r.name))];
    expect(tables.length).toBeGreaterThan(30);
    for (const table of tables) {
      const system = rows.filter((r) => r.name === table && r.policy === "system_all");
      expect(system, table).toEqual([
        {
          name: table,
          policy: "system_all",
          roles: ["backcast_system"],
          permissive: true,
          cmd: "*",
          using: "true",
          check: "true",
        },
      ]);
    }
    // A policy that lets every row through, for anyone but the system role, would undo isolation.
    // The one exception is exchange rates: the same for everyone, and read-only to the app.
    const open = rows.filter(
      (r) => r.policy !== "system_all" && (r.using === "true" || r.check === "true"),
    );
    expect(open.map((r) => [r.name, r.policy, r.cmd])).toEqual([
      ["wh.fx_rates", "reference_read", "r"],
    ]);
  });

  it("0034 swaps backcast_system's BYPASSRLS for policies, and its down swaps them back", async () => {
    const state = async () => {
      const { rows } = await c.query<{ bypass: boolean; policies: number }>(
        `select (select rolbypassrls from pg_roles where rolname = 'backcast_system') as bypass,
           (select count(*)::int from pg_policy where polname = 'system_all') as policies`,
      );
      return rows[0];
    };
    expect(await state()).toMatchObject({ bypass: false });
    expect((await state())?.policies).toBeGreaterThan(30);

    expect(await migrateDown(c, "0033_connection_removed")).toEqual(["0034_system_policies"]);
    expect(await state()).toEqual({ bypass: true, policies: 0 });

    expect(await migrateUp(c)).toEqual(["0034_system_policies"]);
    expect(await state()).toMatchObject({ bypass: false });
  });
});

// Managed Postgres (Amazon RDS, Cloud SQL, Azure) migrates as a role with CREATEROLE and CREATEDB
// but neither SUPERUSER nor BYPASSRLS. Roles are cluster-wide, so this one gets a unique name and is
// dropped afterwards; role passwords other than its own are left alone.
describe.runIf(adminUrl)("migrations as a managed Postgres admin", () => {
  const suffix = randomBytes(4).toString("hex");
  const role = `test_managed_${suffix}`;
  const database = `backcast_managed_${suffix}`;
  const password = "test-only-managed-password";
  let superuser: pg.Client;
  let managed: pg.Client;
  const notices: string[] = [];

  /** Runs on the managed database as the superuser, which seeds and inspects. */
  let inspect: pg.Client;

  beforeAll(async () => {
    superuser = new pg.Client({ connectionString: adminUrl });
    await superuser.connect();
    // The system role exists, created by someone else, as on an install that moved databases.
    await ensureRoles(superuser);
    await superuser.query(
      `create role ${role} login nosuperuser createrole createdb nobypassrls noreplication
       password '${password}'`,
    );
    await superuser.query(`create database ${database} owner ${role}`);
    managed = new pg.Client({ connectionString: urlFor(database, role, password) });
    managed.on("notice", (n) => notices.push(n.message ?? ""));
    await managed.connect();
    inspect = new pg.Client({ connectionString: urlFor(database) });
    await inspect.connect();
  });

  afterAll(async () => {
    await managed?.end();
    await inspect?.end();
    await superuser.query(`drop database if exists ${database} with (force)`);
    await superuser.query(`drop owned by ${role}`);
    await superuser.query(`drop role if exists ${role}`);
    // Leave the system role as 0034 does, for the other test files sharing the cluster.
    await superuser.query("alter role backcast_system nobypassrls");
    await superuser.end();
  });

  it("can't give a role BYPASSRLS, which is why the roles no longer have it", async () => {
    await expect(managed.query(`alter role backcast_system bypassrls`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("joins backcast_system where it may, and says so where it may not", async () => {
    notices.length = 0;
    await ensureRoles(managed);
    expect(notices.join("\n")).toMatch(/is not a member of backcast_system/);

    // What Postgres 16 grants a CREATEROLE role on a role it creates itself.
    await superuser.query(
      `grant backcast_system to ${role} with admin true, inherit false, set false`,
    );
    notices.length = 0;
    await ensureRoles(managed);
    expect(notices).toEqual([]);
    const { rows } = await managed.query<{ member: boolean }>(
      "select pg_has_role(current_user, 'backcast_system', 'usage') as member",
    );
    expect(rows).toEqual([{ member: true }]);
  });

  it("migrates up, skipping BYPASSRLS with a notice, and sees every row it owns", async () => {
    // An install whose system role kept BYPASSRLS, which this admin may not take away.
    await superuser.query("alter role backcast_system bypassrls");
    notices.length = 0;
    expect(await migrateUp(managed)).toEqual(loadMigrations().map((m) => m.id));
    expect(notices.join("\n")).toMatch(/backcast_system keeps BYPASSRLS/);

    // Tables force RLS on their owner; membership in backcast_system lets a migration that fixes
    // data see every workspace's rows.
    const ws = "00000000-0000-4000-8000-000000000340";
    await inspect.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0034')", [ws]);
    const { rowCount } = await managed.query("update workspaces set name = 'seen'");
    expect(rowCount).toBe(1);
  });

  it("migrates down past 0034, skipping BYPASSRLS with a notice where it may not grant it", async () => {
    await superuser.query("alter role backcast_system nobypassrls");
    notices.length = 0;
    expect(await migrateDown(managed, "0033_connection_removed")).toEqual(["0034_system_policies"]);
    expect(notices.join("\n")).toMatch(/backcast_system was not given BYPASSRLS/);
    const { rows } = await inspect.query("select 1 from pg_policy where polname = 'system_all'");
    expect(rows).toEqual([]);
    expect(await migrateUp(managed)).toEqual(["0034_system_policies"]);
  });
});

/** A database on the test cluster, as the superuser or as another role. */
function urlFor(database: string, role?: string, password?: string): string {
  const url = new URL(adminUrl ?? "");
  url.pathname = `/${database}`;
  if (role) url.username = role;
  if (password) url.password = password;
  return url.toString();
}
