// A registered plugin's host services reach the web app: the vault wraps keys with its keyring,
// and sign-up follows its policy. The plugin list, the vault and createAuth are mocked here; the
// vault itself is tested in packages/db and the policies in packages/auth.
import type { MasterKeyring } from "@backcast/db";
import { definePlugin, type BackcastPlugin } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
const vaults: unknown[] = [];
const authConfigs: Record<string, unknown>[] = [];

vi.mock("@backcast/plugins", () => ({ plugins: registered }));
// The move to sources starts as the app does (ADR 0042); it has its own tests.
vi.mock("@backcast/db", () => ({
  connect: vi.fn(() => ({ tenant: {} })),
  systemDatabase: vi.fn(),
  envMasterKeyring: () => ({ currentId: "env:test" }),
  Vault: function Vault(keyring: unknown) {
    vaults.push(keyring);
  },
  templateReportServices: (_tenant: unknown, source: string) => ({
    listFromTemplate: async () => [],
    proposeDraft: async () => `bound to ${source}`,
  }),
  ssoServices: () => ({
    register: async () => ({ providerId: "p", serviceProvider: {} }),
    remove: async () => false,
  }),
  workspaceDeletionServices: () => ({
    deleteWorkspace: async () => ({ status: "missing" }),
    cancelWorkspaceDeletion: async () => false,
  }),
  auditServices: () => ({
    list: async () => ({ events: [], cursor: null }),
    prune: async () => 0,
  }),
  publishedReports: async (_tenant: unknown, workspaceId: string, brandId?: string) => [
    { workspaceId, brandId },
  ],
  pluginShareLinkServices: (_deps: unknown, plugin: string) => ({
    create: async () => ({ linkId: `made by ${plugin}`, url: "", path: "" }),
    revoke: async () => false,
  }),
  pluginMailServices: (_deps: unknown, plugin: string) => ({
    send: async () => ({ outcome: "off", emailId: `sent by ${plugin}`, sent: 0, failed: 0 }),
    sent: async () => [],
  }),
}));
// Many brands at once (ADR 0062) has its own tests, against a database.
vi.mock("@backcast/semantic", () => ({
  brandServices: () => ({
    query: { run: async () => ["a brand"] },
    goals: { progress: async () => ["its targets"] },
  }),
}));
vi.mock("@backcast/report-run", () => ({
  runPublishedReport: async (_tenant: unknown, request: { reportId: string }) => ({
    ran: request.reportId,
  }),
}));
vi.mock("@backcast/report-run/summary", () => ({
  summarizeReport: async (_deps: unknown, plugin: string) => ({ outcome: `asked by ${plugin}` }),
}));
vi.mock("@backcast/auth", () => ({
  createAuth: (config: Record<string, unknown>) => {
    authConfigs.push(config);
    return { auth: {}, serializeSignUp: vi.fn() };
  },
}));

const keyring: MasterKeyring = {
  currentId: "host:1",
  wrap: async () => ({ masterKeyId: "host:1", wrapped: "w" }),
  unwrap: async () => Buffer.alloc(32),
};
const allowSignUp = async () => true;
const allowSocialSignUp = async () => true;

const ENV = {
  DATABASE_SYSTEM_URL: "postgres://localhost/none",
  BACKCAST_AUTH_SECRET: "a-test-only-secret-at-least-32-characters",
  BACKCAST_BASE_URL: "http://localhost:3000",
};

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  registered.length = 0;
  vaults.length = 0;
  authConfigs.length = 0;
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});

describe("with no plugins", () => {
  it("uses the master key from the environment and the core's sign-up policy", async () => {
    const { getVault } = await import("../lib/db.ts");
    const { getAuth } = await import("../lib/auth.ts");
    getVault();
    getAuth();
    expect(vaults).toEqual([{ currentId: "env:test" }]);
    expect(authConfigs[0]).not.toHaveProperty("allowSignUp");
    expect(authConfigs[0]).not.toHaveProperty("allowSocialSignUp");
  });
});

describe("with a plugin", () => {
  it("wraps keys with the plugin's keyring", async () => {
    registered.push(definePlugin({ name: "keys", services: { masterKeyring: () => keyring } }));
    const { getVault } = await import("../lib/db.ts");
    getVault();
    expect(vaults).toHaveLength(1);
    await expect(vaults[0]).resolves.toBe(keyring);
  });

  it("makes the vault again when the plugin's keyring failed to come up", async () => {
    let calls = 0;
    registered.push(
      definePlugin({
        name: "flaky",
        services: {
          masterKeyring: async () => {
            calls += 1;
            if (calls === 1) throw new Error("key service unreachable");
            return keyring;
          },
        },
      }),
    );
    const { getVault } = await import("../lib/db.ts");
    const first = getVault();
    await expect(vaults[0]).rejects.toThrow(/unreachable/);
    const second = getVault();
    expect(second).not.toBe(first);
    await expect(vaults[1]).resolves.toBe(keyring);
    expect(getVault()).toBe(second);
  });

  it("passes the plugin's sign-up policy to auth", async () => {
    registered.push(
      definePlugin({ name: "open", services: { auth: { allowSignUp, allowSocialSignUp } } }),
    );
    const { getAuth } = await import("../lib/auth.ts");
    getAuth();
    expect(authConfigs[0]?.allowSignUp).toBe(allowSignUp);
    expect(authConfigs[0]?.allowSocialSignUp).toBe(allowSocialSignUp);
  });

  it("listens for sign-ins only when a plugin keeps audit logs", async () => {
    const { getAuth } = await import("../lib/auth.ts");
    getAuth();
    expect(authConfigs[0]).not.toHaveProperty("onSession");
    vi.resetModules();
    registered.push(definePlugin({ name: "audit", services: { auditLog: () => true } }));
    (await import("../lib/auth.ts")).getAuth();
    expect(authConfigs[1]?.onSession).toBeTypeOf("function");
  });

  it("starts a plugin with core services bound to its own name", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("DATABASE_URL", "postgres://app@localhost/test");
    const answered = new Promise<unknown>((resolve) => {
      registered.push(
        definePlugin({
          name: "@example/library",
          start: async (core) =>
            resolve([
              await core.reports.proposeDraft("w", {} as never),
              (await core.mail?.send({} as never))?.emailId,
              await core.query?.run({} as never),
              await core.goals?.progress({} as never),
              (await core.shareLinks?.create({} as never))?.linkId,
              await core.reports.published?.("w", "b"),
              (await core.ai?.summarize({} as never))?.outcome,
              await core.reports.run?.({ workspaceId: "w", reportId: "r" }),
            ]),
        }),
      );
    });
    const { register } = await import("../instrumentation.ts");
    await register();
    expect(await answered).toEqual([
      "bound to @example/library",
      "sent by @example/library",
      ["a brand"],
      ["its targets"],
      "made by @example/library",
      [{ workspaceId: "w", brandId: "b" }],
      "asked by @example/library",
      { ran: "r" },
    ]);
  });

  it("refuses to start when two plugins set the same host service", async () => {
    registered.push(
      definePlugin({ name: "one", services: { masterKeyring: () => keyring } }),
      definePlugin({ name: "two", services: { masterKeyring: () => keyring } }),
    );
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { register } = await import("../instrumentation.ts");
      await register();
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(/"one" and "two" both set the host service/),
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      exit.mockRestore();
      logged.mockRestore();
    }
  });
});

describe("with workspace subdomains", () => {
  it("shares the session cookie across the domain and trusts its workspace hosts", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const { getAuth } = await import("../lib/auth.ts");
    getAuth();
    expect(authConfigs[0]?.cookieDomain).toBe("example.com");
    // Under a name of its own, so a host-only cookie from before is ignored, not looped on.
    expect(authConfigs[0]?.cookiePrefix).toBe("backcast-shared");
    expect(authConfigs[0]?.trustedOrigins).toEqual(["https://*.example.com"]);
  });

  it("keeps the cookie on the one host without them", async () => {
    const { getAuth } = await import("../lib/auth.ts");
    getAuth();
    expect(authConfigs[0]).not.toHaveProperty("cookieDomain");
    expect(authConfigs[0]).not.toHaveProperty("cookiePrefix");
    expect(authConfigs[0]).not.toHaveProperty("trustedOrigins");
  });
});

describe("workspace addresses", () => {
  it("allows any well-formed slug with no plugins and no workspace subdomains", async () => {
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
    const { workspaceSlugAllowed } = await import("../lib/plugins.ts");
    expect(await workspaceSlugAllowed("app")).toEqual({ ok: true });
    expect(await workspaceSlugAllowed("acme")).toEqual({ ok: true });
  });

  it("keeps the shared host's label with workspace subdomains", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const { workspaceSlugAllowed } = await import("../lib/plugins.ts");
    expect(await workspaceSlugAllowed("app")).toMatchObject({ ok: false });
    expect(await workspaceSlugAllowed("acme")).toEqual({ ok: true });
  });

  it("keeps the names mail, DNS and browsers look up, before asking a host's policy", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const asked: string[] = [];
    registered.push(
      definePlugin({
        name: "policy",
        services: {
          slugPolicy: (slug) => {
            asked.push(slug);
            return { ok: true };
          },
        },
      }),
    );
    const { workspaceSlugAllowed } = await import("../lib/plugins.ts");
    const { RESERVED_WORKSPACE_LABELS } = await import("../lib/workspace-hosts.ts");
    expect([...RESERVED_WORKSPACE_LABELS].sort()).toEqual(
      [
        "autoconfig",
        "autodiscover",
        "imap",
        "localhost",
        "mail",
        "mx",
        "ns1",
        "ns2",
        "pop",
        "smtp",
        "wpad",
        "www",
      ].sort(),
    );
    for (const slug of RESERVED_WORKSPACE_LABELS) {
      expect(await workspaceSlugAllowed(slug)).toEqual({
        ok: false,
        reason: "That address is reserved for email and web services. Try another.",
      });
    }
    expect(asked).toEqual([]);
    expect(await workspaceSlugAllowed("acme")).toEqual({ ok: true });
    expect(asked).toEqual(["acme"]);
  });

  it("leaves those names alone with workspace subdomains off", async () => {
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
    const { workspaceSlugAllowed } = await import("../lib/plugins.ts");
    const { RESERVED_WORKSPACE_LABELS } = await import("../lib/workspace-hosts.ts");
    for (const slug of RESERVED_WORKSPACE_LABELS) {
      expect(await workspaceSlugAllowed(slug)).toEqual({ ok: true });
    }
  });

  it("asks a host's slug policy, and fails closed when it throws", async () => {
    registered.push(
      definePlugin({
        name: "policy",
        services: {
          slugPolicy: async (slug) => {
            if (slug === "broken") throw new Error("policy service down");
            return slug === "www"
              ? { ok: false, reason: "That address is reserved." }
              : { ok: true };
          },
        },
      }),
    );
    const { workspaceSlugAllowed } = await import("../lib/plugins.ts");
    expect(await workspaceSlugAllowed("www")).toEqual({
      ok: false,
      reason: "That address is reserved.",
    });
    expect(await workspaceSlugAllowed("acme")).toEqual({ ok: true });
    await expect(workspaceSlugAllowed("broken")).rejects.toThrow("policy service down");
  });
});
