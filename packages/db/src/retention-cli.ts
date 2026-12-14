// backcast retention --dry-run
// Lists the warehouse months the daily retention job (ADR 0025) would drop now, with row
// estimates, from BACKCAST_RAW_RETENTION_MONTHS and BACKCAST_WH_RETENTION_MONTHS. Drops nothing:
// only the worker's job drops. Reads the catalog through DATABASE_URL (or DATABASE_SYSTEM_URL or
// DATABASE_ADMIN_URL), so any of the install's roles will do.
import { retentionSettings, retentionWarnings } from "@backcast/core";
import pg from "pg";
import { retentionDryRun } from "./retention.ts";

const args = process.argv.slice(2);
if (!args.includes("--dry-run") || args.some((a) => a !== "--dry-run")) {
  console.error(
    "Usage: backcast retention --dry-run\nLists what data retention would drop now. Only the worker's daily job drops.",
  );
  process.exit(64);
}

let settings;
try {
  settings = retentionSettings(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
for (const warning of retentionWarnings(settings)) console.warn(`warning: ${warning}`);

const url =
  process.env.DATABASE_URL ?? process.env.DATABASE_SYSTEM_URL ?? process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const line of await retentionDryRun(client, settings)) console.log(line);
} finally {
  await client.end();
}
