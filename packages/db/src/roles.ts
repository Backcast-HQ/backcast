import type pg from "pg";

/**
 * Database roles from ADR 0001. Run as the role that runs migrations: a superuser, or a role with
 * CREATEROLE such as the admin user managed Postgres gives you (Amazon RDS, Cloud SQL, Azure).
 */
export const APP_ROLE = "backcast_app";
export const SYSTEM_ROLE = "backcast_system";

/**
 * Creates the app and system roles if they don't exist. Safe to run repeatedly, and concurrently
 * from several databases in one cluster (roles are cluster-wide). Passwords are set only when
 * given, so an existing install keeps its credentials.
 *
 * Neither role gets BYPASSRLS: the system role sees every workspace through each table's
 * `system_all` policy (migration 0034). Creating a role with BYPASSRLS needs a role that has it,
 * which managed Postgres doesn't give you.
 */
export async function ensureRoles(
  admin: pg.ClientBase,
  passwords: { app?: string; system?: string } = {},
): Promise<void> {
  // Two sessions changing the same role at once can fail with "tuple concurrently updated"; the
  // change is idempotent, so try again.
  for (let attempt = 1; ; attempt++) {
    try {
      return await ensureRolesOnce(admin, passwords);
    } catch (error) {
      const concurrent =
        error instanceof Error && /tuple concurrently (updated|deleted)/.test(error.message);
      if (!concurrent || attempt >= 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * attempt * (0.5 + Math.random())));
    }
  }
}

async function ensureRolesOnce(
  admin: pg.ClientBase,
  passwords: { app?: string; system?: string },
): Promise<void> {
  for (const role of [APP_ROLE, SYSTEM_ROLE]) {
    await admin.query(`
      do $$ begin
        create role ${role} login nosuperuser nocreatedb nocreaterole nobypassrls;
      exception when duplicate_object or unique_violation then null;
      end $$`);
  }
  const db = await admin.query<{ db: string }>("select current_database() as db");
  const name = admin.escapeIdentifier(db.rows[0]?.db ?? "");
  for (const role of [APP_ROLE, SYSTEM_ROLE]) {
    await admin.query(`grant connect on database ${name} to ${role}`);
    await admin.query(`grant usage on schema public to ${role}`);
  }
  await coverMigrator(admin);
  if (passwords.app) await setPassword(admin, APP_ROLE, passwords.app);
  if (passwords.system) await setPassword(admin, SYSTEM_ROLE, passwords.system);
}

/**
 * Tables force row level security on their owner too, so a migrating role that is neither a
 * superuser nor BYPASSRLS would see no rows, and a migration that fixes data would quietly change
 * nothing. Making it a member of the system role puts it under the `system_all` policies, so it
 * sees every row, as a superuser does. Postgres 16 gives a CREATEROLE role ADMIN on the roles it
 * creates, so it may grant this; where it can't, say so rather than fail.
 */
async function coverMigrator(admin: pg.ClientBase): Promise<void> {
  await admin.query(`
    do $$ begin
      if exists (
        select 1 from pg_catalog.pg_roles
        where rolname = current_user and not rolsuper and not rolbypassrls
      ) and not pg_catalog.pg_has_role(current_user, '${SYSTEM_ROLE}', 'usage') then
        begin
          execute format('grant ${SYSTEM_ROLE} to %I', current_user);
        exception
          -- Another session made the same grant at the same moment.
          when unique_violation then null;
          when insufficient_privilege then
          raise notice '% is not a member of ${SYSTEM_ROLE} and may not make itself one, so migrations that change existing rows will not see them. Grant ${SYSTEM_ROLE} to % as a role that may.', current_user, current_user;
        end;
      end if;
    end $$`);
}

async function setPassword(admin: pg.ClientBase, role: string, password: string): Promise<void> {
  await admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`);
}
