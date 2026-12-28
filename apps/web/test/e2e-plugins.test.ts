import { describe, expect, it } from "vitest";
import {
  e2ePlugins,
  E2E_HOST_LINKS,
  E2E_FRAME,
  E2E_FRAME_PREFIX,
  E2E_HOST_LINKS_PREFIX,
  E2E_SCOPES_PREFIX,
} from "../lib/e2e-plugins.ts";

describe("the browser checks' stand-in host", () => {
  it("runs only when asked for, and never in production", () => {
    expect(e2ePlugins({})).toEqual([]);
    expect(e2ePlugins({ BACKCAST_E2E_HOST_LINKS: "on", NODE_ENV: "production" })).toEqual([]);
    expect(e2ePlugins({ BACKCAST_E2E_HOST_LINKS: "on", NODE_ENV: "development" })).toHaveLength(1);
  });

  it("adds links only in its own workspaces", async () => {
    const [host] = e2ePlugins({ BACKCAST_E2E_HOST_LINKS: "on" });
    const links = host?.services?.workspaceLinks;
    if (!links) throw new Error("no workspaceLinks");
    expect(await links({ id: "w", slug: `${E2E_HOST_LINKS_PREFIX}x` }, "owner")).toBe(
      E2E_HOST_LINKS,
    );
    expect(await links({ id: "w", slug: "demo" }, "owner")).toEqual([]);
  });

  it("serves custom domains only where it's told to", async () => {
    const on = {
      BACKCAST_E2E_HOST_LINKS: "on",
      BACKCAST_BASE_URL: "http://app.backcast.test:3418",
    };
    expect(e2ePlugins(on)[0]?.services?.customHost).toBeUndefined();
    const [host] = e2ePlugins({ ...on, BACKCAST_E2E_CUSTOM_HOSTS: "reports.agency.test=w1" });
    const serves = host?.services?.customHost;
    if (!serves) throw new Error("no customHost");
    expect(await serves("reports.agency.test")).toEqual({
      workspaceId: "w1",
      origin: "http://reports.agency.test:3418",
    });
    expect(await serves("other.agency.test")).toBeNull();
  });

  it("has an identity provider only where it's told to, for one domain", async () => {
    const on = { BACKCAST_E2E_HOST_LINKS: "on" };
    expect(e2ePlugins(on)[0]?.services?.sso).toBeUndefined();
    const [host] = e2ePlugins({ ...on, BACKCAST_E2E_SSO: "customer.test=p1=w1" });
    const found = { providerId: "p1", workspaceId: "w1" };
    expect(await host?.services?.sso?.providerFor("a@customer.test")).toEqual(found);
    expect(await host?.services?.sso?.providerFor("a@elsewhere.test")).toBeNull();
  });

  it("frames only its own workspaces", async () => {
    const [host] = e2ePlugins({ BACKCAST_E2E_HOST_LINKS: "on" });
    const frame = host?.services?.frame;
    if (!frame) throw new Error("no frame");
    expect(await frame({ id: "w", slug: `${E2E_FRAME_PREFIX}x` })).toBe(E2E_FRAME);
    expect(await frame({ id: "w", slug: "demo" })).toBeNull();
  });

  it("offers brand scopes only in its own workspaces", async () => {
    const [host] = e2ePlugins({ BACKCAST_E2E_HOST_LINKS: "on" });
    const offers = host?.services?.memberScopes;
    if (!offers) throw new Error("no memberScopes");
    expect(await offers({ id: "w", slug: `${E2E_SCOPES_PREFIX}x` })).toBe(true);
    expect(await offers({ id: "w", slug: "demo" })).toBe(false);
  });
});
