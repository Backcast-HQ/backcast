// Test helpers for packages that need a real database: `@backcast/db/testing`.
// Database tests run when DATABASE_URL is set (a superuser, used for setup only). CI sets
// BACKCAST_REQUIRE_DB so a missing database fails the run instead of silently skipping these tests.
export const adminUrl = process.env.DATABASE_URL;
if (!adminUrl && process.env.BACKCAST_REQUIRE_DB) {
  throw new Error("BACKCAST_REQUIRE_DB is set but DATABASE_URL is not");
}

/** The same database, logged in as another role. */
export function urlForRole(role: string, password: string): string {
  const url = new URL(adminUrl ?? "postgres://localhost");
  url.username = role;
  url.password = password;
  return url.toString();
}

/**
 * Creates an empty database for one test file and returns its admin URL plus a drop function.
 * Each file gets its own database, so files can run in parallel.
 */
export async function freshDatabase(
  prefix: string,
): Promise<{ url: string; drop: () => Promise<void> }> {
  const { default: pg } = await import("pg");
  const { randomBytes } = await import("node:crypto");
  const name = `${prefix}_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(adminUrl ?? "");
  url.pathname = `/${name}`;
  return { url: url.toString(), drop: () => dropDatabase(name) };
}

/**
 * Drops a test database, once its own sessions have ended. `pool.end()` resolves when it has asked
 * its connections to close, not when Postgres has ended them, and a forced drop terminates any
 * still ending: the client then gets 57P01 with no listener left, an uncaught error that fails the
 * run. So this waits (up to five seconds) for them to go, and forces only what's left after that.
 */
export async function dropDatabase(name: string): Promise<void> {
  const { default: pg } = await import("pg");
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    for (const until = Date.now() + 5_000; Date.now() < until;) {
      const { rows } = await c.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where datname = $1 and backend_type = 'client backend'`,
        [name],
      );
      if (rows[0]?.n === 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await c.query(`drop database if exists ${name} with (force)`);
  } finally {
    await c.end();
  }
}

// Roles are cluster-wide, so every test file must give backcast_app the same password: files run in
// parallel, and a random one per file would change it under another file's open pool.
const TEST_APP_PASSWORD = "test-only-app-password";
const TEST_SYSTEM_PASSWORD = "test-only-system-password";

/**
 * A fresh database with roles and every migration applied, plus URLs for the app and system roles. Pass
 * `jobs: true` to install the jobs schema too, as the migrate step does.
 */
export async function migratedDatabase(
  prefix: string,
  opts: { jobs?: boolean } = {},
): Promise<{ url: string; appUrl: string; systemUrl: string; drop: () => Promise<void> }> {
  const { default: pg } = await import("pg");
  const { APP_ROLE, ensureRoles, migrateUp, SYSTEM_ROLE } = await import("./index.ts");
  const db = await freshDatabase(prefix);
  const admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  try {
    await ensureRoles(admin, { app: TEST_APP_PASSWORD, system: TEST_SYSTEM_PASSWORD });
    await migrateUp(admin);
  } finally {
    await admin.end();
  }
  if (opts.jobs) {
    const { installJobs } = await import("./jobs.ts");
    await installJobs(db.url);
  }
  const appUrl = new URL(db.url);
  appUrl.username = APP_ROLE;
  appUrl.password = TEST_APP_PASSWORD;
  const systemUrl = new URL(db.url);
  systemUrl.username = SYSTEM_ROLE;
  systemUrl.password = TEST_SYSTEM_PASSWORD;
  return { ...db, appUrl: appUrl.toString(), systemUrl: systemUrl.toString() };
}

/**
 * Fails the next write of a kind to a table as Postgres does the one it ends in a deadlock, and no
 * later one. `writes` counts them from then on, the failed one too.
 */
export async function deadlockOnce(
  admin: { query(sql: string): Promise<{ rows: { n: number }[] }> },
  write: "insert" | "update" | `update of ${string}`,
  table: string,
): Promise<{ writes: () => Promise<number>; end: () => Promise<void> }> {
  // A sequence, since a rollback doesn't take back what it gave out.
  await admin.query(`
    create sequence deadlock_once;
    create function deadlock_once() returns trigger language plpgsql security definer as $$
    begin
      if nextval('public.deadlock_once') = 1 then
        raise exception 'deadlock detected' using errcode = '40P01';
      end if;
      return new;
    end $$;
    create trigger deadlock_once before ${write} on ${table}
      for each row execute function deadlock_once();`);
  return {
    writes: async () => {
      const sql =
        "select case when is_called then last_value else 0 end::int as n from deadlock_once";
      return (await admin.query(sql)).rows[0]?.n ?? 0;
    },
    end: async () => {
      await admin.query("drop function deadlock_once() cascade; drop sequence deadlock_once;");
    },
  };
}
