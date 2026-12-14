// Which limiter the sign-in limits count with: a host's rateLimiter service, else Postgres when the
// system database is set, else memory. The plugin list and the database are mocked.
import type * as Db from "@backcast/db";
import type { RateLimiter, RateLimitSpec, RateLimitStore } from "@backcast/db";
import { definePlugin, type BackcastPlugin } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
const counted: string[] = [];
const store: RateLimitStore = {
  count: async (key) => {
    counted.push(key);
    return { count: 1, expiresAt: new Date(Date.now() + 60_000) };
  },
  window: async () => null,
  forget: async () => undefined,
  sweep: async () => 0,
};
const getSystemDb = vi.fn((url: string, options: unknown) => {
  void url;
  void options;
  return { rateLimits: store };
});

vi.mock("@backcast/plugins", () => ({ plugins: registered }));
// The limits' own pool, made with systemDatabase; the rest of @backcast/db is real.
vi.mock("@backcast/db", async (actual) => ({
  ...(await actual<typeof Db>()),
  systemDatabase: getSystemDb,
}));

const SPEC = { scope: "auth:client", limit: 2, windowMs: 60_000 };

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  registered.length = 0;
  counted.length = 0;
  getSystemDb.mockClear();
  vi.stubEnv("BACKCAST_AUTH_SECRET", "a-test-only-secret-at-least-32-characters");
});

async function limiter() {
  const { rateLimiter } = await import("../lib/rate-limits.ts");
  return rateLimiter(SPEC);
}

describe("rateLimiter", () => {
  it("counts in memory without a system database", async () => {
    vi.stubEnv("DATABASE_SYSTEM_URL", "");
    const t = await limiter();
    expect([await t.hit("a"), await t.hit("a")]).toEqual([0, 0]);
    expect(await t.hit("a")).toBeGreaterThan(0);
    expect(getSystemDb).not.toHaveBeenCalled();
  });

  it("counts in Postgres with one, under a hashed key", async () => {
    vi.stubEnv("DATABASE_SYSTEM_URL", "postgres://localhost/none");
    const t = await limiter();
    expect(getSystemDb).not.toHaveBeenCalled(); // not until the first attempt
    expect(await t.hit("203.0.113.7")).toBe(0);
    expect(counted).toHaveLength(1);
    expect(counted[0]).toMatch(/^auth:client:[A-Za-z0-9_-]{43}$/);
    expect(counted[0]).not.toContain("203.0.113.7");
    // On its own pool, which gives up on a connection after five seconds rather than queueing.
    expect(getSystemDb).toHaveBeenCalledWith("postgres://localhost/none", {
      max: 5,
      connectionTimeoutMillis: 5_000,
    });
  });

  it("uses a host's limiter in place of both, made once and given hashed keys", async () => {
    vi.stubEnv("DATABASE_SYSTEM_URL", "postgres://localhost/none");
    const seen: string[] = [];
    const specs: RateLimitSpec[] = [];
    const hosted: RateLimiter = {
      hit: async (key) => (seen.push(key), 7),
      wait: async () => 0,
      reset: async () => undefined,
    };
    registered.push(
      definePlugin({
        name: "host",
        services: { rateLimiter: (spec) => (specs.push(spec), hosted) },
      }),
    );
    const t = await limiter();
    expect(await t.hit("sam@example.com")).toBe(7);
    expect(await t.hit("sam@example.com")).toBe(7);
    expect(specs).toEqual([SPEC]);
    expect(seen[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(seen[1]).toBe(seen[0]);
    expect(getSystemDb).not.toHaveBeenCalled();
  });

  it("fails the attempt, not the import, when the secret is missing", async () => {
    vi.stubEnv("DATABASE_SYSTEM_URL", "postgres://localhost/none");
    vi.stubEnv("BACKCAST_AUTH_SECRET", "");
    const t = await limiter();
    await expect(t.hit("a")).rejects.toThrow(/BACKCAST_AUTH_SECRET/);
  });
});
