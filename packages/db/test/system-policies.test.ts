// The system role crosses workspaces through each table's system_all policy, with no BYPASSRLS
// (migration 0034, ADR 0001). It must still see and write every workspace's rows, while the app role
// still sees only the workspace it set, and nothing with none set.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const users = { [A]: randomUUID(), [B]: randomUUID() };
const brands = { [A]: randomUUID(), [B]: randomUUID() };
const connections = { [A]: randomUUID(), [B]: randomUUID() };

/** Tables seeded below with one row per workspace, and the column that says whose row it is. */
const TENANT_TABLES = {
  workspaces: "id",
  memberships: "workspace_id",
  brands: "workspace_id",
  connections: "workspace_id",
  "raw.records": "workspace_id",
} as const;
/** Sign-in tables, which have no workspace: only the system role may read them, all of them. */
const AUTH_TABLES = ["users", "sessions", "accounts", "verifications"] as const;

describe.runIf(adminUrl)("system role policies", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let system: pg.Client;
  let app: pg.Client;

  /** Every row's owner in a table, as one role sees it, in a transaction scoped to `workspace`. */
  async function owners(c: pg.Client, table: string, column: string, workspace?: string) {
    await c.query("begin");
    try {
      if (workspace) await c.query("select set_config('app.workspace_id', $1, true)", [workspace]);
      const { rows } = await c.query<{ owner: string }>(
        `select ${column}::text as owner from ${table} order by 1`,
      );
      return rows.map((r) => r.owner);
    } finally {
      await c.query("commit");
    }
  }

  beforeAll(async () => {
    db = await migratedDatabase("backcast_system_policies");
    admin = new pg.Client({ connectionString: db.url });
    system = new pg.Client({ connectionString: db.systemUrl });
    app = new pg.Client({ connectionString: db.appUrl });
    await Promise.all([admin.connect(), system.connect(), app.connect()]);

    // Seeded as the superuser, so the rows exist whatever the policies say.
    for (const ws of [A, B]) {
      const user = users[ws];
      await admin.query("insert into workspaces (id, name, slug) values ($1, 'w', $2)", [
        ws,
        `sp-${ws.slice(0, 8)}`,
      ]);
      await admin.query("insert into users (id, email) values ($1, $2)", [
        user,
        `${user}@example.com`,
      ]);
      await admin.query(
        "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
        [ws, user],
      );
      await admin.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'b', 'UTC', 'USD')`,
        [ws, brands[ws]],
      );
      await admin.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
         values ($1, $2, $3, 'meta-ads', 'act_1', 'c')`,
        [ws, connections[ws], brands[ws]],
      );
      await admin.query(
        "select ensure_month_partitions('raw.records', '2026-12-01', '2026-12-01')",
      );
      await admin.query(
        `insert into raw.records (workspace_id, connection_id, stream, date, row_key, payload, run_id)
         values ($1, $2, 'campaigns', '2026-12-01', '["1"]', '{}', $3)`,
        [ws, connections[ws], randomUUID()],
      );
      await admin.query(
        "insert into sessions (user_id, token, expires_at) values ($1, $2, now() + interval '1 day')",
        [user, randomUUID()],
      );
      await admin.query(
        "insert into accounts (user_id, account_id, provider_id) values ($1, $2, 'credential')",
        [user, user],
      );
      await admin.query(
        "insert into verifications (identifier, value, expires_at) values ($1, 'v', now() + interval '1 day')",
        [user],
      );
    }
  });

  afterAll(async () => {
    await Promise.all([admin?.end(), system?.end(), app?.end()]);
    await db?.drop();
  });

  it("lets the system role see every workspace's rows, with no workspace set", async () => {
    for (const [table, column] of Object.entries(TENANT_TABLES)) {
      expect(await owners(system, table, column), table).toEqual([A, B].sort());
    }
    for (const table of AUTH_TABLES) {
      const { rows } = await system.query(`select 1 from ${table}`);
      expect(rows, table).toHaveLength(2);
    }
  });

  it("still shows the app role only its own workspace's rows, and none with nothing set", async () => {
    for (const [table, column] of Object.entries(TENANT_TABLES)) {
      expect(await owners(app, table, column, A), table).toEqual([A]);
      expect(await owners(app, table, column, B), table).toEqual([B]);
      expect(await owners(app, table, column), table).toEqual([]);
    }
  });

  it("lets the system role write into any workspace, and the app role only into its own", async () => {
    const id = randomUUID();
    await system.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'by system', 'UTC', 'USD')`,
      [B, id],
    );
    const updated = await system.query("update brands set name = 'renamed' where id = $1", [id]);
    expect(updated.rowCount).toBe(1);

    await app.query("begin");
    try {
      await app.query("select set_config('app.workspace_id', $1, true)", [A]);
      await expect(
        app.query(
          `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
           values ($1, $2, 'sneaky', 'UTC', 'USD')`,
          [B, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.query("rollback");
    }
    await system.query("delete from brands where id = $1", [id]);
  });

  it("reads every RLS table unfiltered as the system role, and filtered as the app role", async () => {
    // Covers tables nothing above seeds: the plan shows whether a policy filters the rows. Every
    // partitioned table gets a partition, so its plan isn't folded away as empty.
    const { rows: parents } = await admin.query<{ name: string }>(
      `select c.oid::regclass::text as name from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where c.relkind = 'p' and n.nspname in ('raw', 'wh', 'agg')`,
    );
    for (const { name } of parents) {
      await admin.query(
        "select ensure_month_partitions($1::regclass, '2026-12-01', '2026-12-01')",
        [name],
      );
    }
    const { rows: tables } = await admin.query<{
      name: string;
      system: boolean;
      app: boolean;
    }>(
      `select c.oid::regclass::text as name,
         has_table_privilege('backcast_system', c.oid, 'select') as system,
         has_table_privilege('backcast_app', c.oid, 'select') as app
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'raw', 'wh', 'agg') and c.relkind in ('r', 'p')
         and c.relrowsecurity and not c.relispartition
       order by 1`,
    );
    expect(tables.filter((t) => t.system).length).toBeGreaterThan(30);
    const plan = async (c: pg.Client, table: string) =>
      (await c.query<{ "QUERY PLAN": string }>(`explain (costs off) select * from ${table}`)).rows
        .map((r) => r["QUERY PLAN"])
        .join("\n");
    for (const t of tables) {
      if (t.system) expect(await plan(system, t.name), t.name).not.toMatch(/current_setting|false/);
      // Exchange rates are the same for everyone: readable by the app role in full.
      if (t.app && t.name !== "wh.fx_rates") {
        expect(await plan(app, t.name), t.name).toMatch(/current_setting\('app\./);
      }
    }
  });
  it("turns on and forces RLS on every table, and grants nothing on partitions", async () => {
    // The app role may set any workspace, so RLS is the backstop for a query that forgets its
    // filter. A migration that grants a table but forgets RLS would leave it out of the plan check
    // above, which only covers tables that have it: this catches that. Tables neither role can
    // touch (the migrations ledger) need none.
    const { rows: unprotected } = await admin.query<{ name: string }>(
      `select c.oid::regclass::text as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'raw', 'wh', 'agg') and c.relkind in ('r', 'p')
         and not c.relispartition
         and not (c.relrowsecurity and c.relforcerowsecurity)
         and (has_table_privilege('backcast_app', c.oid, 'select, insert, update, delete')
           or has_table_privilege('backcast_system', c.oid, 'select, insert, update, delete'))
       order by 1`,
    );
    expect(unprotected.map((r) => r.name)).toEqual([]);

    const { rows: grantedPartitions } = await admin.query<{ name: string }>(
      `select c.oid::regclass::text as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'raw', 'wh', 'agg') and c.relispartition
         and (has_table_privilege('backcast_app', c.oid, 'select, insert, update, delete')
           or has_table_privilege('backcast_system', c.oid, 'select, insert, update, delete'))
       order by 1`,
    );
    expect(grantedPartitions.map((r) => r.name)).toEqual([]);
  });
});
