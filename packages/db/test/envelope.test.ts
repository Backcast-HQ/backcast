import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DecryptionError, generateKey, open, seal } from "../src/secrets/envelope.ts";
import { envMasterKeyring, MasterKeyError } from "../src/secrets/master-key.ts";

describe("seal and open", () => {
  const key = generateKey();
  const text = Buffer.from('{"refreshToken":"1//0g-example"}');

  it("round-trips, with a fresh nonce each time", () => {
    const a = seal(key, text, "ctx");
    const b = seal(key, text, "ctx");
    expect(a).not.toBe(b);
    expect(open(key, a, "ctx").equals(text)).toBe(true);
  });

  it("refuses the wrong key, the wrong context and any altered byte", () => {
    const sealed = seal(key, text, "ctx");
    expect(() => open(generateKey(), sealed, "ctx")).toThrow(DecryptionError);
    expect(() => open(key, sealed, "other")).toThrow(DecryptionError);
    const bytes = Buffer.from(sealed, "base64url");
    for (const i of [0, 12, bytes.length - 1]) {
      const altered = Buffer.from(bytes);
      altered[i] = (altered[i] ?? 0) ^ 1;
      expect(() => open(key, altered.toString("base64url"), "ctx")).toThrow(DecryptionError);
    }
    expect(() => open(key, "short", "ctx")).toThrow(DecryptionError);
  });

  it("says nothing about the plaintext when it fails", () => {
    const error = (() => {
      try {
        open(key, seal(key, text, "ctx"), "other");
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).not.toContain("refreshToken");
  });
});

describe("envMasterKeyring", () => {
  const b64 = () => randomBytes(32).toString("base64");

  it("needs a 32-byte key and says how to make one", () => {
    expect(() => envMasterKeyring({})).toThrow(/openssl rand -base64 32/);
    expect(() => envMasterKeyring({ BACKCAST_MASTER_KEY: "too-short" })).toThrow(MasterKeyError);
    expect(() =>
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(16).toString("base64") }),
    ).toThrow(/32 bytes/);
  });

  it("accepts base64 or hex, and the same key always gets the same id", () => {
    const raw = randomBytes(32);
    const a = envMasterKeyring({ BACKCAST_MASTER_KEY: raw.toString("base64") });
    const b = envMasterKeyring({ BACKCAST_MASTER_KEY: raw.toString("hex") });
    expect(a.currentId).toBe(b.currentId);
    expect(a.currentId).toMatch(/^env:[0-9a-f]{16}$/);
    expect(a.currentId).not.toContain(raw.toString("hex").slice(0, 16));
  });

  it("unwraps keys wrapped by a previous master key after rotation", async () => {
    const oldKey = b64();
    const before = envMasterKeyring({ BACKCAST_MASTER_KEY: oldKey });
    const dataKey = generateKey();
    const { masterKeyId, wrapped } = await before.wrap(dataKey, "aad");

    const after = envMasterKeyring({
      BACKCAST_MASTER_KEY: b64(),
      BACKCAST_MASTER_KEY_PREVIOUS: oldKey,
    });
    expect(after.currentId).not.toBe(masterKeyId);
    expect((await after.unwrap(masterKeyId, wrapped, "aad")).equals(dataKey)).toBe(true);

    const forgot = envMasterKeyring({ BACKCAST_MASTER_KEY: b64() });
    await expect(forgot.unwrap(masterKeyId, wrapped, "aad")).rejects.toThrow(/not configured/);
  });
});
