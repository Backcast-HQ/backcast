import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  defineConnector,
  freshCredentials,
  PermanentError,
  ReauthRequiredError,
  type ConnectorDefinition,
} from "../src/index.ts";
import { fakeAdsConnector, MemoryCredentialStore, testContext } from "../src/testing/index.ts";

interface Tokens {
  accessToken: string;
  refreshToken: string;
}
const tokens = z.object({ accessToken: z.string().min(1), refreshToken: z.string().min(1) });
const now = "2026-12-10T12:00:00Z";

// A platform that rotates refresh tokens: each one works once, as Shopify's and Klaviyo's do.
function rotatingPlatform() {
  let issued = 0;
  const spent = new Set<string>();
  const refresh = async ({ credentials }: { credentials: Tokens }) => {
    await new Promise((r) => setTimeout(r, 5)); // let a racing caller in, if the lock lets it
    if (spent.has(credentials.refreshToken)) throw new ReauthRequiredError("refresh token reused");
    spent.add(credentials.refreshToken);
    issued += 1;
    return {
      credentials: { accessToken: `access-${issued}`, refreshToken: `refresh-${issued}` },
      expiresAt: "2026-12-10T13:00:00Z",
    };
  };
  return { refresh, calls: () => issued };
}

const connectorWith = (over: Partial<ConnectorDefinition<unknown, Tokens>>) =>
  ({
    ...fakeAdsConnector,
    credentialsSchema: tokens,
    ...over,
  }) as ConnectorDefinition<unknown, Tokens>;
const ctx = () => {
  const { loginId, http, log, signal, logs } = testContext({
    config: {},
    credentials: {},
    http: async () => new Response(),
  });
  return { loginId, http, log, signal, logs };
};
const stored = (expiresAt: string | null) =>
  new MemoryCredentialStore<Tokens>({
    credentials: { accessToken: "access-0", refreshToken: "refresh-0" },
    expiresAt,
  });

describe("freshCredentials", () => {
  it("locks the login, not the connection, so connections sharing a login refresh once", async () => {
    const platform = rotatingPlatform();
    const connector = connectorWith({ refresh: platform.refresh });
    const store = stored("2026-12-10T12:03:00Z");
    // Two connections of one login, syncing at once.
    const shared = (connectionId: string) => ({ ...ctx(), connectionId, loginId: "login-1" });
    const [a, b] = await Promise.all([
      freshCredentials(connector, store, shared("conn-a"), { now }),
      freshCredentials(connector, store, shared("conn-b"), { now }),
    ]);
    expect(store.lockedIds).toEqual(["login-1", "login-1"]);
    expect(platform.calls()).toBe(1);
    expect(a).toEqual(b);
  });

  it("returns stored credentials while they have time left, or never expire", async () => {
    const platform = rotatingPlatform();
    const connector = connectorWith({ refresh: platform.refresh });
    for (const expiresAt of ["2026-12-10T12:30:00Z", null]) {
      const got = await freshCredentials(connector, stored(expiresAt), ctx(), { now });
      expect(got.accessToken).toBe("access-0");
    }
    expect(platform.calls()).toBe(0);
  });

  it("refreshes near expiry and saves the rotated token before returning", async () => {
    const platform = rotatingPlatform();
    const store = stored("2026-12-10T12:03:00Z");
    const c = ctx();
    const got = await freshCredentials(connectorWith({ refresh: platform.refresh }), store, c, {
      now,
    });
    expect(got).toEqual({ accessToken: "access-1", refreshToken: "refresh-1" });
    expect(store.saves).toEqual([{ credentials: got, expiresAt: "2026-12-10T13:00:00.000Z" }]);
    expect(JSON.stringify(c.logs)).not.toMatch(/access-1|refresh-1/);
  });

  it("refreshes once when two workers race for an expiring token", async () => {
    const platform = rotatingPlatform();
    const connector = connectorWith({ refresh: platform.refresh });
    const store = stored("2026-12-10T11:00:00Z");
    const [a, b] = await Promise.all([
      freshCredentials(connector, store, ctx(), { now }),
      freshCredentials(connector, store, ctx(), { now }),
    ]);
    expect(platform.calls()).toBe(1);
    expect(a).toEqual(b);
  });

  it("refreshes rejected credentials once, however many workers saw the rejection", async () => {
    const platform = rotatingPlatform();
    const connector = connectorWith({ refresh: platform.refresh });
    const store = stored(null);
    const rejected = { ...store.stored.credentials };
    const [a, b] = await Promise.all([
      freshCredentials(connector, store, ctx(), { now, rejected }),
      freshCredentials(connector, store, ctx(), { now, rejected }),
    ]);
    expect(platform.calls()).toBe(1);
    expect(a).toEqual(b);
    expect(a.accessToken).toBe("access-1");
  });

  it("leaves connectors without a hook alone", async () => {
    const store = stored("2026-12-10T11:00:00Z");
    const rejected = { ...store.stored.credentials };
    const plain = await freshCredentials(connectorWith({}), store, ctx(), { now, rejected });
    expect(plain.accessToken).toBe("access-0");
    expect(store.saves).toEqual([]);
  });

  it("refreshes a stored expiry that doesn't parse", async () => {
    const platform = rotatingPlatform();
    const store = stored("2026-12-10 13:00");
    await freshCredentials(connectorWith({ refresh: platform.refresh }), store, ctx(), { now });
    expect(platform.calls()).toBe(1);
  });

  it("compares expiries as instants and stores them in UTC", async () => {
    // 11:30 at -02:00 is 13:30Z: still valid, though it sorts before now as a string.
    const refresh = async () => ({
      credentials: { accessToken: "a", refreshToken: "r" },
      expiresAt: "2026-12-10T11:30:00-02:00",
    });
    const store = stored("2026-12-10T11:00:00Z");
    await freshCredentials(connectorWith({ refresh }), store, ctx(), { now });
    expect(store.stored.expiresAt).toBe("2026-12-10T13:30:00.000Z");
  });

  it("saves nothing when the platform refuses the refresh", async () => {
    const refresh = async (): Promise<never> => {
      throw new ReauthRequiredError("revoked");
    };
    const store = stored("2026-12-10T11:00:00Z");
    const result = freshCredentials(connectorWith({ refresh }), store, ctx(), { now });
    await expect(result).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(store.saves).toEqual([]);
  });

  it("keeps a bad refresh result, due at once, and fails as a connector bug", async () => {
    const cases: NonNullable<ConnectorDefinition<unknown, Tokens>["refresh"]>[] = [
      async () => ({
        credentials: { accessToken: "leaked-secret", refreshToken: "" },
        expiresAt: null,
      }),
      async () => ({
        credentials: { accessToken: "a", refreshToken: "r" },
        expiresAt: "2026-12-10T11:00:00Z",
      }),
    ];
    for (const refresh of cases) {
      const store = stored("2026-12-10T11:00:00Z");
      const result = freshCredentials(connectorWith({ refresh }), store, ctx(), { now });
      await expect(result).rejects.toBeInstanceOf(PermanentError);
      await expect(result).rejects.not.toThrow(/leaked-secret/);
      expect(store.saves).toHaveLength(1);
      expect(store.stored.expiresAt).toBe(now);
    }
  });

  it("allows a refresh margin only with a refresh hook", () => {
    expect(() => defineConnector(connectorWith({ refreshMarginSeconds: 600 }))).toThrow(
      /needs a refresh hook/,
    );
    const platform = rotatingPlatform();
    expect(() =>
      defineConnector(connectorWith({ refresh: platform.refresh, refreshMarginSeconds: 600 })),
    ).not.toThrow();
  });
});
