// Tests that change backcast_system's BYPASSRLS. Roles are cluster-wide, and every other database
// test file migrates through 0034, which changes that attribute too, so these run on their own,
// after every other test file (the "serial" project in vitest.config.ts).
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureRoles, loadMigrations, migrateDown, migrateUp } from "../src/index.ts";
import { adminUrl, freshDatabase } from "./support.ts";

/** 0034 and every migration after it, which going down past 0034 takes away too. */
const fromSystemPolicies = () =>
  loadMigrations()
    .map((m) => m.id)
    .filter((id) => id >= "0034");

describe.runIf(adminUrl)("migration 0034 as a superuser", () => {
  let db: { url: string; drop: () => Promise<void> };
  let c: pg.Client;

  beforeAll(async () => {
    db = await freshDatabase("backcast_system_role");
    c = new pg.Client({ connectionString: db.url });
    await c.connect();
    await ensureRoles(c);
    await migrateUp(c);
  });

  afterAll(async () => {
    await c?.end();
    await db?.drop();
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

    expect(await migrateDown(c, "0033_connection_removed")).toEqual(
      [...fromSystemPolicies()].reverse(),
    );
    expect(await state()).toEqual({ bypass: true, policies: 0 });

    expect(await migrateUp(c)).toEqual(fromSystemPolicies());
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
    expect(await migrateDown(managed, "0033_connection_removed")).toEqual(
      [...fromSystemPolicies()].reverse(),
    );
    expect(notices.join("\n")).toMatch(/backcast_system was not given BYPASSRLS/);
    const { rows } = await inspect.query("select 1 from pg_policy where polname = 'system_all'");
    expect(rows).toEqual([]);
    expect(await migrateUp(managed)).toEqual(fromSystemPolicies());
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
