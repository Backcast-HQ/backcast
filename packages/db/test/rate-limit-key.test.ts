// The key a rate limiter stores: an HMAC with a key derived (HKDF, "backcast:rate-limits:v1") from
// the install's secret. Pinned, so a change to the derivation, which would reset every count, is a
// deliberate one.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashedKeys, rateLimitKey, type RateLimiter } from "../src/index.ts";

const SECRET = "a-test-only-secret-at-least-32-characters";

describe("rateLimitKey", () => {
  it("is the HMAC under the derived key, not under the raw secret", () => {
    const key = rateLimitKey(SECRET, "auth:client", "203.0.113.7");
    expect(key).toBe("B_ZiuPU9SRxyH4jBcmnKWJrktzvrfPDiMRaFQZXaSxs");
    const raw = createHmac("sha256", SECRET).update("auth:client\n203.0.113.7").digest("base64url");
    expect(key).not.toBe(raw);
  });

  it("is what hashedKeys hands the limiter it wraps", async () => {
    const seen: string[] = [];
    const inner: RateLimiter = {
      hit: async (key) => (seen.push(key), 0),
      wait: async () => 0,
      reset: async () => undefined,
    };
    await hashedKeys(inner, "auth:client", SECRET).hit("203.0.113.7");
    expect(seen).toEqual([rateLimitKey(SECRET, "auth:client", "203.0.113.7")]);
  });
});
