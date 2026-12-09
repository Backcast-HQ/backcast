import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

/**
 * Hand-written SQL migrations (ADR 0005). Each lives in migrations/NNNN_name/ with up.sql and
 * down.sql, runs in its own transaction, and is recorded in public.schema_migrations.
 *
 * A stable contract: a host workspace runs its own migrations through loadMigrations, migrateUp and
 * migrateDown, in the same NNNN_name folder format, recorded in the same public.schema_migrations.
 * Its migrations are numbered from 9000 up, so they sort after the core's and roll back first.
 * migrateDown stops with "has no files" at any applied id missing from the list it's given: the
 * core's own rollback stops at the host's migrations until those are rolled back, and the host
 * rolls back only its own by passing a target below 9000 (or the core's and its own together).
 * Keep those three functions' signatures, the folder format and the ledger table as they are, and
 * never number a core migration 9000 or above (test/migration-numbers.test.ts checks).
 */
// Built from a variable, so bundlers (Next's, for the web app, which imports this package but never
// migrates) don't try to resolve the folder as a module.
const RELATIVE_DIR = ["..", "migrations"].join("/");
export const MIGRATIONS_DIR =
  process.env.BACKCAST_MIGRATIONS_DIR ?? fileURLToPath(new URL(RELATIVE_DIR, import.meta.url));

export interface Migration {
  id: string;
  up: string;
  down: string;
}

export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{4}_[a-z0-9_]+$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .map((id) => ({
      id,
      up: readFileSync(join(dir, id, "up.sql"), "utf8"),
      down: readFileSync(join(dir, id, "down.sql"), "utf8"),
    }));
}

async function applied(admin: pg.ClientBase): Promise<string[]> {
  await admin.query(`create table if not exists public.schema_migrations (
    id text primary key,
    applied_at timestamptz not null default now()
  )`);
  const { rows } = await admin.query<{ id: string }>(
    "select id from public.schema_migrations order by id",
  );
  return rows.map((r) => r.id);
}

async function inTransaction(admin: pg.ClientBase, fn: () => Promise<void>): Promise<void> {
  await admin.query("begin");
  try {
    await fn();
    await admin.query("commit");
  } catch (error) {
    await admin.query("rollback");
    throw error;
  }
}

/** Applies every pending migration in order. Returns the ids applied. */
export async function migrateUp(admin: pg.ClientBase, migrations = loadMigrations()) {
  const done = new Set(await applied(admin));
  const ran: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    await inTransaction(admin, async () => {
      await admin.query(m.up);
      await admin.query("insert into public.schema_migrations (id) values ($1)", [m.id]);
    });
    ran.push(m.id);
  }
  return ran;
}

/** Reverts applied migrations, newest first, down to (but not including) `target`. */
export async function migrateDown(
  admin: pg.ClientBase,
  target: string | null = null,
  migrations = loadMigrations(),
) {
  const byId = new Map(migrations.map((m) => [m.id, m]));
  const ran: string[] = [];
  for (const id of (await applied(admin)).reverse()) {
    if (target !== null && id <= target) break;
    const m = byId.get(id);
    if (!m) throw new Error(`Applied migration ${id} has no files`);
    await inTransaction(admin, async () => {
      await admin.query(m.down);
      await admin.query("delete from public.schema_migrations where id = $1", [id]);
    });
    ran.push(id);
  }
  return ran;
}
