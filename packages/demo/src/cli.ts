// pnpm --filter @backcast/demo load
// Loads the demo workspace into a migrated database, as the worker does on first boot with
// BACKCAST_DEMO=on, but in the foreground: for the browser checks in CI and for local e2e databases.
// Needs DATABASE_URL as the app role (backcast_app). Idempotent: running it again reloads the same rows.
import { connect } from "@backcast/db";
import { loadDemo } from "./load.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const db = connect(url, { max: 4 });
try {
  const rows = await loadDemo(db, { log: (line) => console.log(line) });
  console.log(`demo workspace loaded: ${rows} rows`);
} finally {
  await db.close();
}
