import { createHash } from "node:crypto";
import { KEY_BYTES, open, seal } from "./envelope.ts";

/**
 * Wraps and unwraps workspace data keys. Self-hosted installs use keys from the environment; Cloud
 * will plug in a KMS-backed implementation of the same interface.
 */
export interface MasterKeyring {
  /** The id of the key new data keys are wrapped with. */
  readonly currentId: string;
  wrap(dataKey: Buffer, aad: string): Promise<{ masterKeyId: string; wrapped: string }>;
  unwrap(masterKeyId: string, wrapped: string, aad: string): Promise<Buffer>;
}

export class MasterKeyError extends Error {
  override readonly name: string = "MasterKeyError";
}

const HOW =
  "Generate one with `openssl rand -base64 32` and keep a copy somewhere safe: " +
  "without it, saved credentials can't be decrypted.";

function parseKey(value: string, variable: string): Buffer {
  const text = value.trim();
  const bytes = /^[0-9a-f]{64}$/i.test(text)
    ? Buffer.from(text, "hex")
    : Buffer.from(text, "base64");
  if (bytes.length !== KEY_BYTES) {
    throw new MasterKeyError(`${variable} must be ${KEY_BYTES} bytes, base64 or hex. ${HOW}`);
  }
  return bytes;
}

/** A stable, non-secret name for a key, stored next to each data key it wraps. */
function keyId(key: Buffer): string {
  const digest = createHash("sha256").update("backcast-master-key-id\0").update(key).digest("hex");
  return `env:${digest.slice(0, 16)}`;
}

/**
 * The master key from `BACKCAST_MASTER_KEY`. To rotate, move the old key to
 * `BACKCAST_MASTER_KEY_PREVIOUS` (comma-separated for several) and set a new one: existing data keys
 * still unwrap, and new ones are wrapped with the new key.
 */
export function envMasterKeyring(env: NodeJS.ProcessEnv = process.env): MasterKeyring {
  const current = env.BACKCAST_MASTER_KEY;
  if (!current) throw new MasterKeyError(`BACKCAST_MASTER_KEY is not set. ${HOW}`);
  const keys = new Map<string, Buffer>();
  const currentKey = parseKey(current, "BACKCAST_MASTER_KEY");
  const currentId = keyId(currentKey);
  keys.set(currentId, currentKey);
  for (const previous of (env.BACKCAST_MASTER_KEY_PREVIOUS ?? "").split(",")) {
    if (!previous.trim()) continue;
    const key = parseKey(previous, "BACKCAST_MASTER_KEY_PREVIOUS");
    keys.set(keyId(key), key);
  }

  return {
    currentId,
    wrap: (dataKey, aad) =>
      Promise.resolve({ masterKeyId: currentId, wrapped: seal(currentKey, dataKey, aad) }),
    unwrap: (masterKeyId, wrapped, aad) => {
      const key = keys.get(masterKeyId);
      if (!key) {
        return Promise.reject(
          new MasterKeyError(
            `this data key was wrapped by master key ${masterKeyId}, which is not configured. ` +
              "Set it as BACKCAST_MASTER_KEY or add it to BACKCAST_MASTER_KEY_PREVIOUS.",
          ),
        );
      }
      return Promise.resolve(open(key, wrapped, aad));
    },
  };
}
