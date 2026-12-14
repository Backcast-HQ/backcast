// pnpm --filter @backcast/db migrate [up|down [target]]
// Needs DATABASE_ADMIN_URL (a role that may create roles and own tables). Optional
// BACKCAST_APP_DB_PASSWORD and BACKCAST_SYSTEM_DB_PASSWORD set the role passwords. `up` also installs
// or upgrades the jobs schema (pg-boss).
import pg from "pg";
import { installJobs, JOBS_SCHEMA } from "./jobs.ts";
import { migrateDown, migrateUp } from "./migrate.ts";
import { ensureRoles } from "./roles.ts";

const [command = "up", target] = process.argv.slice(2);
const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error("DATABASE_ADMIN_URL is not set");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
// Role setup and migrations explain anything they had to skip, such as a role attribute managed
// Postgres won't let them change.
client.on("notice", (notice) => console.log(`notice: ${notice.message}`));
await client.connect();
try {
  const passwords: { app?: string; system?: string } = {};
  if (process.env.BACKCAST_APP_DB_PASSWORD) passwords.app = process.env.BACKCAST_APP_DB_PASSWORD;
  if (process.env.BACKCAST_SYSTEM_DB_PASSWORD)
    passwords.system = process.env.BACKCAST_SYSTEM_DB_PASSWORD;
  await ensureRoles(client, passwords);
  const ran =
    command === "down" ? await migrateDown(client, target ?? null) : await migrateUp(client);
  console.log(ran.length ? `${command}: ${ran.join(", ")}` : `${command}: nothing to do`);
  // The jobs schema follows the installed pg-boss, not the migration list: install or upgrade it
  // on every `up`. `down` leaves it alone; it holds no tenant data.
  if (command !== "down") {
    await installJobs(url);
    console.log(`jobs: ${JOBS_SCHEMA} is current`);
  }
} finally {
  await client.end();
}
