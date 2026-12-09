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
});
