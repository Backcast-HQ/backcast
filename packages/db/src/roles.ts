import type pg from "pg";

/** Database roles from ADR 0001. Run as a superuser (or a role with CREATEROLE) before migrations. */
export const APP_ROLE = "backcast_app";
export const SYSTEM_ROLE = "backcast_system";

/**
 * Creates the app and system roles if they don't exist. Safe to run repeatedly, and concurrently
 * from several databases in one cluster (roles are cluster-wide). Passwords are set only when
 * given, so an existing install keeps its credentials.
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
  for (const [role, bypass] of [
    [APP_ROLE, "nobypassrls"],
    [SYSTEM_ROLE, "bypassrls"],
  ] as const) {
    await admin.query(`
      do $$ begin
        create role ${role} login nosuperuser nocreatedb nocreaterole ${bypass};
      exception when duplicate_object or unique_violation then null;
      end $$`);
  }
  const db = await admin.query<{ db: string }>("select current_database() as db");
  const name = admin.escapeIdentifier(db.rows[0]?.db ?? "");
  for (const role of [APP_ROLE, SYSTEM_ROLE]) {
    await admin.query(`grant connect on database ${name} to ${role}`);
    await admin.query(`grant usage on schema public to ${role}`);
  }
  if (passwords.app) await setPassword(admin, APP_ROLE, passwords.app);
  if (passwords.system) await setPassword(admin, SYSTEM_ROLE, passwords.system);
}

async function setPassword(admin: pg.ClientBase, role: string, password: string): Promise<void> {
  await admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`);
}
