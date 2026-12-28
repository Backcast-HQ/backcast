import * as branding from "@backcast/branding";
import type { MasterKeyring } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  askAuditLog,
  askHostTemplates,
  askSyncConcurrency,
  brandTheme,
  definePlugin,
  hostServiceOwners,
  PluginConflictError,
  resolveHostServices,
  startHostKeyring,
  startPlugins,
  SYNC_CONCURRENCY_DEFAULT,
  SYNC_CONCURRENCY_MAX,
  askOperateAsWrite,
  tellOperateAs,
  THEME_TOKENS,
  themeCss,
  tileColors,
  type CoreServices,
  type OperateAsEvent,
  type HostServices,
  type HostTemplate,
} from "../src/index.ts";

const keyring: MasterKeyring = {
  currentId: "test:1",
  wrap: async () => ({ masterKeyId: "test:1", wrapped: "w" }),
  unwrap: async () => Buffer.alloc(32),
};
const allowSignUp = async () => true;

describe("resolveHostServices", () => {
  it("sets nothing with no plugins, so the core's defaults apply", () => {
    expect(resolveHostServices([])).toEqual({});
  });

  it("takes each service from the plugin that set it", () => {
    const services = resolveHostServices([
      definePlugin({ name: "keys", services: { masterKeyring: () => keyring } }),
      definePlugin({ name: "sign-up", services: { auth: { allowSignUp } } }),
      definePlugin({ name: "nothing" }),
    ]);
    expect(services.masterKeyring?.()).toBe(keyring);
    expect(services.auth?.allowSignUp).toBe(allowSignUp);
  });

  it("refuses two plugins that set the same service, naming both", () => {
    const run = () =>
      resolveHostServices([
        definePlugin({ name: "first", services: { auth: { allowSignUp } } }),
        definePlugin({ name: "second", services: { auth: {} } }),
      ]);
    expect(run).toThrow(PluginConflictError);
    expect(run).toThrow(/"first" and "second" both set the host service "auth"/);
  });

  it("ignores a service a plugin left undefined", () => {
    const services = resolveHostServices([
      // A plugin written without exactOptionalPropertyTypes may leave a key set to undefined.
      definePlugin({
        name: "a",
        services: { masterKeyring: undefined } as unknown as HostServices,
      }),
      definePlugin({ name: "b", services: { masterKeyring: () => keyring } }),
    ]);
    expect(services.masterKeyring?.()).toBe(keyring);
  });

  it("treats the workspace services like any other: one plugin each", () => {
    const brandAllowance = () => ({ ok: true }) as const;
    const workspaceLinks = () => [];
    const services = resolveHostServices([
      definePlugin({ name: "limits", services: { brandAllowance } }),
      definePlugin({ name: "links", services: { workspaceLinks } }),
    ]);
    expect(services.brandAllowance).toBe(brandAllowance);
    expect(services.workspaceLinks).toBe(workspaceLinks);
    expect(() =>
      resolveHostServices([
        definePlugin({ name: "first", services: { brandAllowance } }),
        definePlugin({ name: "second", services: { brandAllowance } }),
      ]),
    ).toThrow(/"first" and "second" both set the host service "brandAllowance"/);
  });

  it("refuses two plugins with the same name", () => {
    expect(() => resolveHostServices([{ name: "twin" }, { name: "twin" }])).toThrow(
      /Two plugins are named "twin"/,
    );
  });
});

describe("startHostKeyring", () => {
  it("hands back the keyring the plugin made, sync or async", async () => {
    await expect(startHostKeyring(() => keyring)).resolves.toBe(keyring);
    await expect(startHostKeyring(async () => keyring)).resolves.toBe(keyring);
  });

  it("fails when making the keyring fails, thrown or rejected", async () => {
    await expect(
      startHostKeyring(() => {
        throw new Error("no key service");
      }),
    ).rejects.toThrow(/no key service/);
    await expect(startHostKeyring(() => Promise.reject(new Error("down")))).rejects.toThrow(/down/);
  });

  it("fails a keyring that never comes up, rather than waiting forever", async () => {
    await expect(startHostKeyring(() => new Promise<MasterKeyring>(() => {}), 20)).rejects.toThrow(
      /took longer than 20 ms/,
    );
  });
});

describe("askHostTemplates", () => {
  const workspace = { id: "w", slug: "acme" };
  const brand = { id: "b", businessType: "online_store" as const };
  const template: HostTemplate = {
    id: "monthly",
    version: 1,
    library: "Library",
    kind: "report",
    name: "Monthly",
    definition: {},
    locked: false,
  };

  it("hands back the host's list, sync or async, asked for the workspace and brand", async () => {
    const asked: unknown[] = [];
    await expect(
      askHostTemplates(
        (w, b) => {
          asked.push(w, b);
          return [template];
        },
        workspace,
        brand,
      ),
    ).resolves.toEqual([template]);
    expect(asked).toEqual([workspace, brand]);
    await expect(askHostTemplates(async () => [template], workspace, brand)).resolves.toEqual([
      template,
    ]);
  });

  it("fails when the host fails, or answers with something that isn't a list", async () => {
    await expect(
      askHostTemplates(
        () => {
          throw new Error("library down");
        },
        workspace,
        brand,
      ),
    ).rejects.toThrow(/library down/);
    const notAList = (() => ({})) as unknown as NonNullable<HostServices["reportTemplates"]>;
    await expect(askHostTemplates(notAList, workspace, brand)).rejects.toThrow(/aren't a list/);
  });

  it("fails a host that doesn't answer in time, so the pickers don't wait on it", async () => {
    await expect(
      askHostTemplates(() => new Promise<HostTemplate[]>(() => {}), workspace, brand, 20),
    ).rejects.toThrow(/took longer than 20 ms/);
  });
});

describe("askOperateAsWrite", () => {
  const check = {
    sessionId: "s",
    workspaceId: "w",
    userId: "u",
    staff: { name: "Sam", email: "sam@example.com" },
  };

  it("answers true only for a true answer", async () => {
    expect(await askOperateAsWrite(() => true, check)).toBe(true);
    expect(await askOperateAsWrite(async () => true, check)).toBe(true);
    expect(await askOperateAsWrite(() => false, check)).toBe(false);
    expect(await askOperateAsWrite(() => "yes" as unknown as boolean, check)).toBe(false);
  });

  it("fails when the hook throws or takes too long", async () => {
    await expect(
      askOperateAsWrite(() => {
        throw new Error("down");
      }, check),
    ).rejects.toThrow("down");
    await expect(
      askOperateAsWrite(() => new Promise<boolean>(() => undefined), check, 20),
    ).rejects.toThrow(/took longer than 20 ms/);
  });
});

describe("askAuditLog", () => {
  const workspace = { id: "w", slug: "acme", name: "not the host's to know" };

  it("passes the id and slug, and takes a plain yes or no", async () => {
    const asked: unknown[] = [];
    const hook = (answer: boolean) => (w: unknown) => {
      asked.push(w);
      return answer;
    };
    expect(await askAuditLog(hook(true), workspace)).toBe(true);
    expect(await askAuditLog(async (w) => hook(false)(w), workspace)).toBe(false);
    expect(asked).toEqual([
      { id: "w", slug: "acme" },
      { id: "w", slug: "acme" },
    ]);
  });

  it("fails for any other answer, a throw, and one that takes too long", async () => {
    await expect(askAuditLog(() => undefined as unknown as boolean, workspace)).rejects.toThrow(
      "true or false",
    );
    await expect(
      askAuditLog(() => {
        throw new Error("down");
      }, workspace),
    ).rejects.toThrow("down");
    await expect(
      askAuditLog(() => new Promise<boolean>(() => undefined), workspace, 20),
    ).rejects.toThrow(/took longer than 20 ms/);
  });
});

describe("askSyncConcurrency", () => {
  const workspace = { id: "w", slug: "acme", name: "not the host's to know" };
  const ask = async (hook: HostServices["syncConcurrency"], timeoutMs?: number) => {
    const errors: unknown[] = [];
    const answer = await askSyncConcurrency(hook, workspace, (e) => errors.push(e), timeoutMs);
    return { answer, errors };
  };

  it("is nothing without the service", async () => {
    expect(await ask(undefined)).toEqual({ answer: undefined, errors: [] });
  });

  it("passes the id and slug, and takes a whole number of at least 1, up to the most", async () => {
    const asked: unknown[] = [];
    const hook = (w: unknown) => {
      asked.push(w);
      return 5;
    };
    expect(await ask(hook)).toEqual({ answer: 5, errors: [] });
    expect(asked).toEqual([{ id: "w", slug: "acme" }]);
    expect(await ask(async () => 1)).toEqual({ answer: 1, errors: [] });
    expect(await ask(() => SYNC_CONCURRENCY_MAX)).toEqual({ answer: 10, errors: [] });
    expect(await ask(() => 5000)).toEqual({ answer: SYNC_CONCURRENCY_MAX, errors: [] });
  });

  it("is the default, with the error reported, for any other answer", async () => {
    for (const bad of [0, -1, 2.5, NaN, Infinity, "4", null, undefined, true]) {
      const { answer, errors } = await ask(() => bad as number);
      expect(answer, String(bad)).toBe(SYNC_CONCURRENCY_DEFAULT);
      expect(errors, String(bad)).toEqual([expect.any(TypeError)]);
    }
  });

  it("is the default, with the error reported, for a throw, a rejection or a slow answer", async () => {
    const down = new Error("down");
    const thrown = await ask(() => {
      throw down;
    });
    expect(thrown).toEqual({ answer: 2, errors: [down] });
    expect(await ask(() => Promise.reject(down))).toEqual({ answer: 2, errors: [down] });
    const slow = await ask(() => new Promise<number>(() => undefined), 20);
    expect(slow.answer).toBe(2);
    expect(slow.errors).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/took longer than 20 ms/) }),
    ]);
  });

  it("may be set by one plugin only", () => {
    const services = { syncConcurrency: () => 3 };
    expect(() =>
      resolveHostServices([
        definePlugin({ name: "first", services }),
        definePlugin({ name: "second", services }),
      ]),
    ).toThrow(/"first" and "second" both set the host service "syncConcurrency"/);
  });
});

describe("tellOperateAs", () => {
  const event: OperateAsEvent = {
    sessionId: "s",
    workspaceId: "w",
    userId: "u",
    staff: { name: "Sam", email: "sam@example.com" },
    reason: "help",
    write: false,
    startedAt: new Date(0),
    expiresAt: new Date(1_800_000),
    endedAt: null,
  };

  it("passes the event and settles when the hook does", async () => {
    const got: OperateAsEvent[] = [];
    await tellOperateAs((e) => void got.push(e), event);
    expect(got).toEqual([event]);
  });

  it("fails when the hook throws, rejects or takes too long", async () => {
    await expect(
      tellOperateAs(() => {
        throw new Error("down");
      }, event),
    ).rejects.toThrow("down");
    await expect(tellOperateAs(async () => Promise.reject(new Error("no")), event)).rejects.toThrow(
      "no",
    );
    await expect(
      tellOperateAs(() => new Promise<void>(() => undefined), event, 20),
    ).rejects.toThrow(/took longer than 20 ms/);
  });

  it("gives the hook a copy of the staff, so it can't change the core's", async () => {
    await tellOperateAs((e) => {
      e.staff.name = "changed";
    }, event);
    expect(event.staff.name).toBe("Sam");
  });
});

describe("hostServiceOwners", () => {
  it("names the plugin that set each service, and none for a service nobody set", () => {
    const owners = hostServiceOwners([
      definePlugin({ name: "@example/keys", services: { masterKeyring: () => keyring } }),
      definePlugin({
        name: "@example/library",
        services: { reportTemplates: () => [] },
      }),
    ]);
    expect(owners).toEqual({ masterKeyring: "@example/keys", reportTemplates: "@example/library" });
  });
});

describe("startPlugins", () => {
  const coreFor = (name: string): CoreServices => ({
    reports: {
      listFromTemplate: async () => [],
      proposeDraft: async () => (name === "@example/a" ? "skipped" : "detached"),
    },
  });

  it("starts each plugin with its own services, and reports one that fails without stopping the rest", async () => {
    const got: string[] = [];
    const failed: string[] = [];
    const settled = new Promise<void>((resolve) => {
      startPlugins(
        [
          definePlugin({
            name: "@example/a",
            start: async (core) => {
              got.push(`a:${await core.reports.proposeDraft("w", {} as never)}`);
            },
          }),
          definePlugin({ name: "@example/none" }),
          definePlugin({
            name: "@example/throws",
            start: () => {
              throw new Error("boom");
            },
          }),
          definePlugin({
            name: "@example/b",
            start: async (core) => {
              got.push(`b:${await core.reports.proposeDraft("w", {} as never)}`);
              resolve();
            },
          }),
        ],
        (plugin) => coreFor(plugin.name),
        (plugin, error) => failed.push(`${plugin.name}: ${(error as Error).message}`),
      );
    });
    await settled;
    await new Promise((r) => setTimeout(r, 0));
    expect(got.sort()).toEqual(["a:skipped", "b:detached"]);
    expect(failed).toEqual(["@example/throws: boom"]);
  });
});

describe("brand theme re-exports", () => {
  it("are branding's own functions and token list, not copies", () => {
    expect(brandTheme).toBe(branding.brandTheme);
    expect(themeCss).toBe(branding.themeCss);
    expect(tileColors).toBe(branding.tileColors);
    expect(THEME_TOKENS).toBe(branding.THEME_TOKENS);
  });

  it("derive a brand's colors from its accent", () => {
    const theme = brandTheme("#6b2d5c");
    if (!theme) throw new Error("expected a theme for a plum accent");
    expect(Object.keys(theme.light).sort()).toEqual([...THEME_TOKENS].sort());
    expect(themeCss(theme)).toContain(`--action:${theme.light.action};`);
    expect(tileColors(theme).light.background).toBe(theme.light.action);
    expect(brandTheme("#1f4a3f")).toBeNull();
  });
});
