import type { MasterKeyring } from "@backcast/db";
import { describe, expect, it } from "vitest";
import {
  definePlugin,
  PluginConflictError,
  resolveHostServices,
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

  it("refuses two plugins with the same name", () => {
    expect(() => resolveHostServices([{ name: "twin" }, { name: "twin" }])).toThrow(
      /Two plugins are named "twin"/,
    );
  });
});
