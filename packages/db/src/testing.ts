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
  return {
    url: url.toString(),
    drop: async () => {
      const c = new pg.Client({ connectionString: adminUrl });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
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
