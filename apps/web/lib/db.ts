// The web app's database connections, made on first use so `next build` needs no environment.
// getDb is the app role, under RLS; getSystemDb is backcast_system, for the few named tasks that
// run before a workspace is known (checking an API key).
import {
  connect,
  envMasterKeyring,
  systemDatabase,
  Vault,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { startHostKeyring } from "@backcast/plugin-api";
import { hostServices } from "./plugins.ts";

let app: Connection | undefined;
let system: SystemDatabase | undefined;
let vault: Vault | undefined;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

export function getDb(): Connection {
  app ??= connect(env("DATABASE_URL"));
  return app;
}

export function getSystemDb(): SystemDatabase {
  // Its own small pool, beside the one sign-in keeps (lib/auth.ts): two connections at most.
  system ??= systemDatabase(env("DATABASE_SYSTEM_URL"), { max: 2 });
  return system;
}

/**
 * The vault that seals connector credentials (ADR 0006). Made on first use, so a missing or
 * malformed BACKCAST_MASTER_KEY fails the first save of credentials, not every page. A plugin may
 * supply the master keyring instead (the masterKeyring host service).
 */
export function getVault(): Vault {
  if (vault) return vault;
  const hosted = hostServices().masterKeyring;
  if (!hosted) {
    vault = new Vault(envMasterKeyring());
    return vault;
  }
  const keyring = startHostKeyring(hosted);
  const made = new Vault(keyring);
  // A keyring that failed or timed out coming up (its key service unreachable, say) is tried again
  // next time.
  keyring.catch(() => {
    if (vault === made) vault = undefined;
  });
  vault = made;
  return vault;
}
