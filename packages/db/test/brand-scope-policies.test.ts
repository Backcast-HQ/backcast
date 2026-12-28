// Every table a brand owns holds a member to their brands (migration 0122, ADR 0060). This finds
// the tables itself, so a new one without a brand_scope policy fails here: give it the policy that
// fits (0122 has each kind), or list it below with the reason it needs none.
//
// Each table really is read and written, not only its policy looked at. Seeding a hundred tables
// with rows their checks accept would be a second schema to keep up, so in this throwaway database
// the constraints are dropped and each table gets one row of the member's brand and one of another
// brand. Row level security reads the rows the same way.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminUrl, migratedDatabase } from "./support.ts";

/** Tables the app role can touch that hold nothing of one brand, or that everyone may read. */
const NO_BRAND: Record<string, string> = {
  workspaces: "the workspace itself",
  users: "read through memberships, which has the policy",
  workspace_keys: "the workspace's own data keys",
  ai_settings: "the workspace's provider",
  ai_usage: "token counts toward the workspace's monthly allowance, with no names",
  hidden_connectors: "which connectors the workspace offers",
  report_templates: "made to be used on any brand",
  operate_as_sessions: "support sessions, by member",
  pseudonym_erasures: "one-way hashes, for the worker",
  "wh.fx_rates": "exchange rates, the same for everyone",
};
/** Tables a client (ADR 0060) reads as anyone with their brands does: what a report is made of. */
const CLIENT_READS = new Set([
  "workspaces",
  "users", // through memberships, which shows a client only themselves
  "brands",
  "brand_logos",
  "connections", // which sources a query may read; no page of a client's shows them
  "sync_state", // how far each source is complete
  "connection_field_picks",
  "brand_lead_actions",
  "brand_purchase_actions",
  "engagements",
  "efforts",
  "effort_links",
  "target_versions", // through targets, which shows only shared ones
  "custom_dimensions",
  "custom_metrics",
  "lookup_tables",
  "lookup_entries",
]);
/** Read by a client only where a condition holds: tested in client-role.test.ts. */
const CLIENT_SOME = ["targets", "brand_notes", "reports", "report_versions"];
/** Read by everyone where brand_id is null; each has rows with a brand too. */
const WORKSPACE_WIDE = ["custom_dimensions", "custom_metrics", "lookup_tables"];
/** Held to people rather than one brand's rows: tested in brand-scopes.test.ts. */
const PEOPLE = ["memberships", "membership_brands", "invitations", "invitation_brands"];
/** The audit log (ADR 0061): read only by someone with every brand, and written by anyone. */
const LOG = "audit_events";
/** Hidden whole from anyone held to some brands. */
const EVERY_BRAND_ONLY = ["shopify_redactions", "platform_apps"];

/** Tables of a workspace the app role can't touch at all, so a person reaches none of their rows. */
const SYSTEM_ONLY: Record<string, string> = {
  membership_departures: "who left, so a provider can't add them back (ADR 0064)",
  outside_recipients: "hashes of who a plugin emails outside, and who unsubscribed (ADR 0059)",
  plugin_emails: "what a plugin sent and to whom, by user id or hash (ADR 0039)",
  session_handoffs: "hashes of sign-ins on their way to a custom domain (ADR 0063)",
  sso_domains: "the email domains a workspace's identity provider signs in (ADR 0064)",
  sso_providers: "a workspace's identity providers, set up by the host (ADR 0064)",
  sso_requests: "sign-ins an identity provider was asked for (ADR 0064)",
  workspace_deletions: "the record a deleted workspace leaves (ADR 0039)",
  workspace_sessions: "sessions held to one workspace, by hash (ADR 0063)",
};

const WS = randomUUID();
const MEMBER = randomUUID();
/** Every id in the member's rows, and in the other brand's. */
const MINE = randomUUID();
const THEIRS = randomUUID();

interface Table {
  name: string;
  partitioned: boolean;
  insert: boolean;
  update: boolean;
  delete: boolean;
}

describe.runIf(adminUrl)("brand scope policies", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let app: pg.Client;
  let tables: Table[];
  let scoped: Table[];

  /** Runs `fn` as the app role with the given settings, and takes back whatever it changed. */
  async function as<T>(settings: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    await app.query("begin");
    try {
      for (const [k, v] of Object.entries({ "app.workspace_id": WS, ...settings })) {
        await app.query("select set_config($1, $2, true)", [k, v]);
      }
      return await fn();
    } finally {
      await app.query("rollback");
    }
  }
  const member = (brandIds?: string) => ({
    "app.member_id": MEMBER,
    // The assistant's tables also ask whose the row is.
    "app.user_id": MEMBER,
    "app.member_role": "member",
    ...(brandIds === undefined ? {} : { "app.brand_ids": brandIds }),
  });
  /** Whose rows a table shows, as `mine` and `theirs`. */
  async function seen(table: string): Promise<string[]> {
    const { rows } = await app.query<{ whose: string }>(
      `select case when to_jsonb(t)::text like $1 then 'mine' else 'theirs' end as whose
       from ${table} t order by 1`,
      [`%${MINE}%`],
    );
    return rows.map((r) => r.whose);
  }

  /** A row whose every id is `id`, but for its workspace and person. */
  async function rowFor(table: string, id: string) {
    const { rows: columns } = await admin.query<{ name: string; type: string }>(
      `select attname as name, format_type(atttypid, atttypmod) as type from pg_attribute
       where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''`,
      [table],
    );
    const values: [string, unknown][] = columns.flatMap(({ name, type }): [string, unknown][] => {
      if (name === "workspace_id") return [[name, WS]];
      if (["user_id", "created_by"].includes(name)) return [[name, MEMBER]];
      if (type === "uuid") return [[name, id]];
      if (type === "date") return [[name, "2026-12-01"]];
      return [];
    });
    return {
      sql: `insert into ${table} (${values.map(([n]) => n).join(", ")})
            values (${values.map((_, i) => `$${i + 1}`).join(", ")})`,
      params: values.map(([, v]) => v),
    };
  }

  beforeAll(async () => {
    db = await migratedDatabase("backcast_scope_policies");
    admin = new pg.Client({ connectionString: db.url });
    app = new pg.Client({ connectionString: db.appUrl });
    await Promise.all([admin.connect(), app.connect()]);
    ({ rows: tables } = await admin.query<Table>(
      `select c.oid::regclass::text as name, c.relkind = 'p' as partitioned,
         has_table_privilege('backcast_app', c.oid, 'insert') as insert,
         has_any_column_privilege('backcast_app', c.oid, 'update') as update,
         has_table_privilege('backcast_app', c.oid, 'delete') as delete
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'raw', 'wh', 'agg') and c.relkind in ('r', 'p')
         and not c.relispartition
         and has_any_column_privilege('backcast_app', c.oid, 'select, insert, update')
       order by 1`,
    ));
    scoped = tables.filter(
      (t) => !(t.name in NO_BRAND) && !PEOPLE.includes(t.name) && t.name !== LOG,
    );

    for (const t of tables) {
      if (t.partitioned) {
        await admin.query(
          "select ensure_month_partitions($1::regclass, '2026-12-01', '2026-12-01')",
          [t.name],
        );
      }
    }
    // Every constraint and trigger off, and nothing required: only the policies are left.
    const { rows: constraints } = await admin.query<{ t: string; name: string }>(
      `select conrelid::regclass::text as t, conname as name from pg_constraint
       where conrelid <> 0 and conparentid = 0 and coninhcount = 0
         and connamespace in (select oid from pg_namespace where nspname in ('public', 'raw', 'wh', 'agg'))
         and contype in ('c', 'f', 'p', 'u', 'x')
       order by contype = 'f' desc`,
    );
    for (const { t, name } of constraints) {
      await admin.query(`alter table ${t} drop constraint if exists "${name}" cascade`);
    }
    const { rows: required } = await admin.query<{ t: string; name: string }>(
      `select a.attrelid::regclass::text as t, a.attname as name
       from pg_attribute a join pg_class c on c.oid = a.attrelid
       where a.attnum > 0 and a.attnotnull and not a.attisdropped and not c.relispartition
         and c.relkind in ('r', 'p') and c.relnamespace in
           (select oid from pg_namespace where nspname in ('public', 'raw', 'wh', 'agg'))`,
    );
    for (const { t, name } of required) {
      await admin.query(`alter table ${t} alter column "${name}" drop not null`);
    }
    await admin.query("set session_replication_role = replica");
    for (const t of scoped) {
      for (const id of [MINE, THEIRS]) {
        const row = await rowFor(t.name, id);
        await admin.query(row.sql, row.params);
      }
    }
  }, 120_000);

  afterAll(async () => {
    await Promise.all([admin?.end(), app?.end()]);
    await db?.drop();
  });

  it("covers every table the app role can touch, or says why one needs no brand", async () => {
    const { rows } = await admin.query<{ name: string }>(
      `select distinct polrelid::regclass::text as name from pg_policy
       where polname = 'brand_scope' and not polpermissive and polcmd in ('*', 'r')
         and polroles = array['backcast_app'::regrole::oid]`,
    );
    const covered = new Set(rows.map((r) => r.name));
    const missing = tables.filter((t) => !covered.has(t.name)).map((t) => t.name);
    expect(missing.sort()).toEqual(Object.keys(NO_BRAND).sort());
    expect(scoped.length).toBeGreaterThan(80);
  });

  it("leaves out only the tables the app role can't touch, each for a reason", async () => {
    const { rows } = await admin.query<{ name: string }>(
      `select c.oid::regclass::text as name from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
         join pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id'
       where n.nspname in ('public', 'raw', 'wh', 'agg') and c.relkind in ('r', 'p')
         and not c.relispartition
         and not has_any_column_privilege('backcast_app', c.oid, 'select, insert, update')
         and not has_table_privilege('backcast_app', c.oid, 'delete')
       order by 1`,
    );
    expect(rows.map((r) => r.name)).toEqual(Object.keys(SYSTEM_ONLY).sort());
  });

  it("reads the scope once per query, never per row", async () => {
    // A function called outside a sub-select runs for every row, which a warehouse table can't take.
    const { rows } = await admin.query<{ name: string; policy: string; expr: string }>(
      `select polrelid::regclass::text as name, polname as policy,
         coalesce(pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) as expr
       from pg_policy where polname ~ '^(brand|client)_scope'`,
    );
    for (const { name, policy, expr } of rows) {
      const bare = expr.replaceAll(/SELECT (app_\w+)\(\)/g, "");
      expect(bare, `${name} ${policy}`).not.toMatch(
        /app_(all_brands|brand_ids|connection_ids|member_id|is_client)\(/,
      );
    }
  });

  it("shows a member held to one brand only that brand's rows, in every table", async () => {
    await as(member(`{${MINE}}`), async () => {
      for (const { name } of scoped) {
        const rows = EVERY_BRAND_ONLY.includes(name) ? [] : ["mine"];
        expect(await seen(name), name).toEqual(rows);
      }
    });
  });

  it("shows no brand's rows to a member with no brands, or whose brands were never set", async () => {
    for (const brands of ["{}", undefined, ""]) {
      await as(member(brands), async () => {
        for (const { name } of scoped) {
          expect(await seen(name), `${name} with ${String(brands)}`).toEqual([]);
        }
      });
    }
  });

  it("shows everything to a member with every brand, and to a process acting for the workspace", async () => {
    for (const settings of [member("*"), { "app.user_id": MEMBER }]) {
      await as(settings, async () => {
        for (const { name } of scoped) {
          expect(await seen(name), name).toEqual(["mine", "theirs"]);
        }
      });
    }
    // Still only inside the workspace.
    await as({ ...member("*"), "app.workspace_id": randomUUID() }, async () => {
      for (const { name } of scoped) expect(await seen(name), name).toEqual([]);
    });
  });

  it("hides from a client every table but those listed", async () => {
    const reads = (name: string) =>
      CLIENT_READS.has(name) || CLIENT_SOME.includes(name) || name.startsWith("wh.");
    const { rows } = await admin.query<{ name: string }>(
      `select polrelid::regclass::text as name from pg_policy
       where polname = 'client_scope' and not polpermissive and polcmd in ('*', 'r')
         and polroles = array['backcast_app'::regrole::oid]`,
    );
    const covered = new Set(rows.map((r) => r.name));
    // A new table fails here until it has a client_scope policy or is listed as read, with care.
    const undecided = tables.filter(
      (t) => !covered.has(t.name) && !CLIENT_READS.has(t.name) && !t.name.startsWith("wh."),
    );
    expect(undecided.map((t) => t.name)).toEqual([]);
    // A client whose role was never set is still one: the least anyone gets.
    for (const role of ["client", undefined]) {
      const { "app.member_role": _, ...rest } = member(`{${MINE}}`);
      await as({ ...rest, ...(role ? { "app.member_role": role } : {}) }, async () => {
        for (const { name } of scoped) {
          // The rows seeded are internal, unpublished and undecided: nothing of these four shows,
          // nor what hangs off them.
          const some = CLIENT_SOME.includes(name) || name === "target_versions";
          expect(await seen(name), name).toEqual(reads(name) && !some ? ["mine"] : []);
        }
      });
    }
    // Nobody else is touched by it.
    await as({ ...member("*"), "app.member_role": "admin" }, async () => {
      for (const { name } of scoped) expect(await seen(name), name).toEqual(["mine", "theirs"]);
    });
  });

  it("refuses an unreadable scope rather than guessing", async () => {
    await expect(as(member("not-a-list"), () => seen("brands"))).rejects.toMatchObject({
      code: "22P02",
    });
  });

  it("lets a scoped member add, change and delete no other brand's rows", async () => {
    for (const t of scoped) {
      const theirs = await rowFor(t.name, THEIRS);
      if (t.insert) {
        await expect(
          as(member(`{${MINE}}`), () => app.query(theirs.sql, theirs.params)),
          `insert into ${t.name}`,
        ).rejects.toMatchObject({ code: "42501" });
      }
      const most = EVERY_BRAND_ONLY.includes(t.name) ? 0 : 1;
      if (t.delete) {
        await as(member(`{${MINE}}`), async () => {
          const { rowCount } = await app.query(`delete from ${t.name}`);
          expect(rowCount, `delete from ${t.name}`).toBe(most);
        });
      }
      const { rows: columns } = await admin.query<{ name: string }>(
        `select attname as name from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''
           and has_column_privilege('backcast_app', attrelid, attnum, 'update') limit 1`,
        [t.name],
      );
      const column = columns[0]?.name;
      if (column) {
        await as(member(`{${MINE}}`), async () => {
          const { rowCount } = await app.query(`update ${t.name} set ${column} = ${column}`);
          expect(rowCount, `update ${t.name}`).toBe(most);
        });
      }
    }
  });

  it("lets a scoped member read the workspace's own fields, metrics and lookups, never change them", async () => {
    const wide = randomUUID();
    await admin.query("delete from lookup_entries");
    for (const name of WORKSPACE_WIDE) {
      const row = await rowFor(name, wide);
      await admin.query(row.sql, row.params);
      await admin.query(`update ${name} set brand_id = null where id = $1`, [wide]);
    }
    for (const id of [MINE, wide]) {
      const row = await rowFor("lookup_entries", id);
      await admin.query(row.sql, row.params);
    }
    const entry = await rowFor("lookup_entries", wide);
    await as(member(`{${MINE}}`), async () => {
      for (const name of WORKSPACE_WIDE) {
        const { rows } = await app.query<{ id: string }>(`select id from ${name}`);
        expect(rows.map((r) => r.id).sort(), name).toEqual([MINE, wide].sort());
        // Neither changed, nor taken over for their brand.
        const taken = await app.query(`update ${name} set brand_id = $1 where id = $2`, [
          MINE,
          wide,
        ]);
        expect(taken.rowCount, name).toBe(0);
        expect((await app.query(`delete from ${name} where id = $1`, [wide])).rowCount).toBe(0);
      }
      expect((await app.query("select 1 from lookup_entries")).rowCount).toBe(2);
      expect((await app.query("delete from lookup_entries")).rowCount).toBe(1);
    });
    await expect(
      as(member(`{${MINE}}`), () => app.query(entry.sql, entry.params)),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
