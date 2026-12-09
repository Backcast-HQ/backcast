import type { MasterKeyring } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  definePlugin,
  PluginConflictError,
  resolveHostServices,
  startHostKeyring,
  type HostServices,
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
