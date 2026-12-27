// backcast rewrap-keys
// Moves every workspace data key onto the current master key (BACKCAST_MASTER_KEY) after a
// rotation, so the old keys can come off BACKCAST_MASTER_KEY_PREVIOUS (ADR 0006). Runs as
// backcast_system through DATABASE_SYSTEM_URL (or DATABASE_ADMIN_URL, the migrating role, which can
// see every row too). Prints counts and master key ids only, never key material.
import pg from "pg";
import { envMasterKeyring, MasterKeyError } from "./secrets/master-key.ts";
import { rewrapWorkspaceKeys } from "./secrets/rewrap.ts";

if (process.argv.length > 2) {
  console.error(
    "Usage: backcast rewrap-keys\nRe-wraps workspace data keys with BACKCAST_MASTER_KEY, using BACKCAST_MASTER_KEY_PREVIOUS to open them.",
  );
  process.exit(64);
}

let keyring;
try {
  keyring = envMasterKeyring(process.env);
} catch (error) {
  console.error(error instanceof MasterKeyError ? error.message : "the master key is invalid");
  process.exit(1);
}

const url = process.env.DATABASE_SYSTEM_URL ?? process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error("DATABASE_SYSTEM_URL is not set");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const result = await rewrapWorkspaceKeys(client, keyring);
  console.log(`current master key: ${keyring.currentId}`);
  console.log(`re-wrapped: ${result.rewrapped}`);
  console.log(`on the current master key: ${result.current}`);
  for (const { masterKeyId, count, reason } of result.failed) {
    console.error(
      reason === "not_configured"
        ? `error: ${count} data key(s) are wrapped by master key ${masterKeyId}, which is not configured. Add that key to BACKCAST_MASTER_KEY_PREVIOUS and run again.`
        : `error: ${count} data key(s) wrapped by master key ${masterKeyId} could not be opened with it. They were left as they are.`,
    );
  }
  if (result.failed.length) process.exitCode = 1;
  else console.log("done: every data key is on the current master key");
} finally {
  await client.end();
}
