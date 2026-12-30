// Failed sign-ins count per browser where the account signed in before, so someone guessing at an
// account can't lock its owner out, even when the app can't see client addresses (no
// BACKCAST_TRUSTED_PROXY_HOPS) and X-Forwarded-For, which the client could have written, is ignored.
// Auth and the request are mocked; the limits count in memory.
import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deviceCookieName,
  deviceId,
  failedSignInKey,
  newDeviceToken,
} from "../lib/sign-in-device.ts";

const SECRET = "a-test-only-secret-at-least-32-characters";
const OWNER = "owner@example.com";

describe("device cookies", () => {
  it("accept only a token made for the same account with the same secret", () => {
    const token = newDeviceToken(OWNER, SECRET);
    const id = deviceId(token, OWNER, SECRET);
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(deviceId(token, "other@example.com", SECRET)).toBeNull();
    expect(deviceId(token, OWNER, `${SECRET}-other`)).toBeNull();
    const [tokenId, sig] = token.split(".");
    expect(deviceId(`${tokenId}.${sig?.slice(1)}x`, OWNER, SECRET)).toBeNull();
    expect(deviceId(`${tokenId}.${sig}.x`, OWNER, SECRET)).toBeNull();
    expect(deviceId(`${"A".repeat(22)}.${sig}`, OWNER, SECRET)).toBeNull();
    expect(deviceId(undefined, OWNER, SECRET)).toBeNull();
    expect(deviceId("", OWNER, SECRET)).toBeNull();
    // Each browser gets its own.
    expect(deviceId(newDeviceToken(OWNER, SECRET), OWNER, SECRET)).not.toBe(id);
  });

  it("are named per account without naming it, with __Host- over https", () => {
    const https = { BACKCAST_BASE_URL: "https://backcast.example.com" };
    const http = { BACKCAST_BASE_URL: "http://localhost:3000" };
    const name = deviceCookieName(OWNER, SECRET, https);
    expect(name).toMatch(/^__Host-backcast-device-[A-Za-z0-9_-]{16}$/);
    expect(name).not.toContain("owner");
    expect(deviceCookieName(OWNER, SECRET, http)).toBe(name.replace(/^__Host-/, ""));
    expect(deviceCookieName("other@example.com", SECRET, https)).not.toBe(name);
  });
});

describe("failedSignInKey", () => {
  it("counts a known browser on its own, else the address with the account, else the account", () => {
    expect(failedSignInKey(OWNER, { device: "d1", client: "203.0.113.7" })).toBe(
      `${OWNER} device d1`,
    );
    expect(failedSignInKey(OWNER, { device: null, client: "203.0.113.7" })).toBe(
      `${OWNER} 203.0.113.7`,
    );
    expect(failedSignInKey(OWNER, { device: null, client: null })).toBe(OWNER);
  });
});

// The sign-in action, end to end with the limits counting in memory.
const signInEmail = vi.fn();
const jar = new Map<string, string>();
const set = vi.fn((name: string, value: string) => void jar.set(name, value));
let forwardedFor: string | null = null;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set,
    delete: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("../lib/auth.ts", () => ({
  emailVerificationRequired: () => false,
  getAuth: () => ({ api: { signInEmail } }),
  signUpWithPassword: vi.fn(),
  signInProviders: () => [],
}));
vi.mock("../lib/rate-limits.ts", async () => {
  const { memoryRateLimiter } = await import("../lib/throttle.ts");
  return { rateLimiter: memoryRateLimiter };
});

// The attempt isn't called a password here: CodeQL can't tell FormData's fields apart, so a value
// named one would read as reaching the email's HMAC.
function form(attempt: string): FormData {
  const f = new FormData();
  f.set("email", OWNER);
  f.set("password", attempt);
  return f;
}

const RIGHT = "the-right-password";

describe("sign-in with no trusted proxy", () => {
  beforeEach(() => {
    vi.resetModules();
    jar.clear();
    set.mockClear();
    forwardedFor = null;
    vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "0");
    vi.stubEnv("BACKCAST_AUTH_SECRET", SECRET);
    vi.stubEnv("BACKCAST_BASE_URL", "https://backcast.example.com");
    signInEmail.mockReset();
    signInEmail.mockImplementation(async ({ body }: { body: { password: string } }) => {
      if (body.password !== RIGHT) {
        throw new APIError("UNAUTHORIZED", {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Invalid email or password",
        });
      }
      return {};
    });
  });

  it("gives a browser a device cookie when the account signs in on it", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    await expect(signIn({}, form(RIGHT))).rejects.toThrow("redirect /");
    const name = deviceCookieName(OWNER, SECRET);
    expect(set).toHaveBeenCalledWith(name, expect.any(String), {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    const token = jar.get(name);
    expect(deviceId(token, OWNER, SECRET)).not.toBeNull();
    // Signing in again keeps the same one.
    await expect(signIn({}, form(RIGHT))).rejects.toThrow("redirect /");
    expect(jar.get(name)).toBe(token);
  });

  it("lets the owner's browser in while guesses from elsewhere have locked the account", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    // The owner signed in on this browser before.
    const ownerToken = newDeviceToken(OWNER, SECRET);
    // Someone else guesses, writing X-Forwarded-For to look like many clients: ignored with no
    // trusted proxy, so every guess counts against the account alone.
    for (let i = 0; i < 10; i++) {
      forwardedFor = `198.51.100.${i}`;
      expect((await signIn({}, form(`guess-${i}`))).error).toContain(
        "That email and password don't match an account.",
      );
    }
    expect((await signIn({}, form("guess-10"))).error).toMatch(/^Too many attempts/);
    // Even the right password from a browser that never signed in as the owner waits.
    expect((await signIn({}, form(RIGHT))).error).toMatch(/^Too many attempts/);
    // A forged or another account's cookie is no better.
    jar.set(deviceCookieName(OWNER, SECRET), `${ownerToken.split(".")[0]}.forged`);
    expect((await signIn({}, form(RIGHT))).error).toMatch(/^Too many attempts/);
    jar.set(deviceCookieName(OWNER, SECRET), newDeviceToken("other@example.com", SECRET));
    expect((await signIn({}, form(RIGHT))).error).toMatch(/^Too many attempts/);
    // The owner's browser has its own count.
    jar.set(deviceCookieName(OWNER, SECRET), ownerToken);
    forwardedFor = null;
    await expect(signIn({}, form(RIGHT))).rejects.toThrow("redirect /");
    expect(signInEmail).toHaveBeenCalledTimes(11);
  });

  it("still limits guesses from a browser the account signed in on", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    jar.set(deviceCookieName(OWNER, SECRET), newDeviceToken(OWNER, SECRET));
    for (let i = 0; i < 10; i++) await signIn({}, form(`guess-${i}`));
    expect((await signIn({}, form(RIGHT))).error).toMatch(/^Too many attempts/);
  });
});
