import { describe, expect, it } from "vitest";
import {
  checkServerHostname,
  classifyHost,
  isOwnOrigin,
  publicUrl,
  sharedUrl,
  workspaceDomain,
  workspaceOrigin,
  workspacePath,
  workspaceUrl,
} from "../lib/workspace-hosts.ts";

const OFF = { BACKCAST_BASE_URL: "https://backcast.example.com" };
const ON = {
  BACKCAST_BASE_URL: "https://app.example.com",
  BACKCAST_WORKSPACE_DOMAIN: "example.com",
};
const LOCAL = {
  BACKCAST_BASE_URL: "http://app.backcast.test:3461",
  BACKCAST_WORKSPACE_DOMAIN: "backcast.test",
};
function on(env: Record<string, string>) {
  const config = workspaceDomain(env);
  if (!config) throw new Error("expected the mode on");
  return config;
}
const config = on(ON);
const local = on(LOCAL);

describe("workspaceDomain", () => {
  it("is off unless BACKCAST_WORKSPACE_DOMAIN is set", () => {
    expect(workspaceDomain(OFF)).toBeNull();
    expect(workspaceDomain({ ...OFF, BACKCAST_WORKSPACE_DOMAIN: " " })).toBeNull();
  });

  it("reads the domain and the shared host", () => {
    expect(config.domain).toBe("example.com");
    expect(config.shared.hostname).toBe("app.example.com");
    expect(workspaceDomain({ ...ON, BACKCAST_WORKSPACE_DOMAIN: ".Example.COM" })?.domain).toBe(
      "example.com",
    );
  });

  it("refuses a setup that can't share a sign-in", () => {
    expect(() =>
      workspaceDomain({
        BACKCAST_BASE_URL: "https://backcast.other.com",
        BACKCAST_WORKSPACE_DOMAIN: "example.com",
      }),
    ).toThrow(/directly under/);
    expect(() =>
      workspaceDomain({
        BACKCAST_BASE_URL: "https://a.b.example.com",
        BACKCAST_WORKSPACE_DOMAIN: "example.com",
      }),
    ).toThrow(/directly under/);
    expect(() => workspaceDomain({ BACKCAST_WORKSPACE_DOMAIN: "example.com" })).toThrow(
      /BACKCAST_BASE_URL/,
    );
    expect(() => workspaceDomain({ ...ON, BACKCAST_WORKSPACE_DOMAIN: "localhost" })).toThrow(
      /domain name/,
    );
    expect(() => workspaceDomain({ ...ON, BACKCAST_WORKSPACE_DOMAIN: "exa mple.com" })).toThrow(
      /domain name/,
    );
  });
});

describe("classifyHost", () => {
  it("knows the shared host, with or without a port", () => {
    expect(classifyHost(config, "app.example.com")).toEqual({ kind: "shared" });
    expect(classifyHost(local, "app.backcast.test:3461")).toEqual({ kind: "shared" });
  });

  it("treats hosts outside the domain as the shared host (health checks, IPs)", () => {
    expect(classifyHost(config, "localhost:3000")).toEqual({ kind: "shared" });
    expect(classifyHost(config, "10.0.0.4")).toEqual({ kind: "shared" });
    expect(classifyHost(config, "example.com")).toEqual({ kind: "shared" });
    expect(classifyHost(config, null)).toEqual({ kind: "shared" });
  });

  it("reads a workspace's slug from its host", () => {
    expect(classifyHost(config, "acme.example.com")).toEqual({ kind: "workspace", slug: "acme" });
    expect(classifyHost(config, "ACME.example.com.")).toEqual({ kind: "workspace", slug: "acme" });
    expect(classifyHost(local, "acme.backcast.test:3461")).toEqual({
      kind: "workspace",
      slug: "acme",
    });
  });

  it("names no workspace for a label no workspace could have", () => {
    for (const host of [
      "a.b.example.com",
      "-x.example.com",
      "x_y.example.com",
      "evilexample.com",
    ]) {
      expect(classifyHost(config, host).kind).not.toBe("workspace");
    }
    expect(classifyHost(config, "a.b.example.com")).toEqual({ kind: "none" });
  });
});

describe("links", () => {
  it("keep /w/<slug> when the mode is off", () => {
    expect(workspacePath("acme", "", OFF)).toBe("/w/acme");
    expect(workspacePath("acme", "/b/1", OFF)).toBe("/w/acme/b/1");
    expect(workspaceUrl("acme", "/b/1", OFF)).toBe("/w/acme/b/1");
    expect(sharedUrl("/?all", OFF)).toBe("/?all");
  });

  it("drop the prefix on the workspace's host, and go absolute from elsewhere", () => {
    expect(workspacePath("acme", "", ON)).toBe("/");
    expect(workspacePath("acme", "/b/1", ON)).toBe("/b/1");
    expect(workspaceUrl("acme", "", ON)).toBe("https://acme.example.com/");
    expect(workspaceUrl("acme", "/b/1", LOCAL)).toBe("http://acme.backcast.test:3461/b/1");
    expect(sharedUrl("/?all", ON)).toBe("https://app.example.com/?all");
    expect(workspaceOrigin(local, "beta")).toBe("http://beta.backcast.test:3461");
  });
});

describe("isOwnOrigin", () => {
  it("accepts the shared host and workspace hosts", () => {
    expect(isOwnOrigin(config, new URL("https://app.example.com/x"))).toBe(true);
    expect(isOwnOrigin(config, new URL("https://acme.example.com/b/1"))).toBe(true);
    expect(isOwnOrigin(local, new URL("http://acme.backcast.test:3461/"))).toBe(true);
  });

  it("refuses anywhere else", () => {
    for (const url of [
      "https://evil.com/",
      "http://acme.example.com/",
      "https://acme.example.com:8443/",
      "https://a.b.example.com/",
      "https://acme.example.com.evil.com/",
      "https://user@acme.example.com/",
      "https://example.com/",
    ]) {
      expect(isOwnOrigin(config, new URL(url)), url).toBe(false);
    }
  });
});

describe("checkServerHostname", () => {
  const PROD = { ...ON, NODE_ENV: "production" };

  it("refuses a built server bound to a loopback name with the mode on", () => {
    for (const HOSTNAME of ["127.0.0.1", "::1", "0:0:0:0:0:0:0:1", "127.1.2.3"]) {
      expect(() => checkServerHostname({ ...PROD, HOSTNAME }), HOSTNAME).toThrow(
        /HOSTNAME=0\.0\.0\.0/,
      );
    }
  });

  it("allows every other case", () => {
    expect(() => checkServerHostname({ ...PROD, HOSTNAME: "0.0.0.0" })).not.toThrow();
    // Next calls the server "localhost" on both sides then, so nothing loops.
    expect(() => checkServerHostname({ ...PROD, HOSTNAME: "localhost" })).not.toThrow();
    expect(() => checkServerHostname({ ...PROD, HOSTNAME: "::" })).not.toThrow();
    expect(() => checkServerHostname({ ...PROD })).not.toThrow();
    expect(() => checkServerHostname({ ...ON, HOSTNAME: "localhost" })).not.toThrow();
    expect(() =>
      checkServerHostname({ ...OFF, NODE_ENV: "production", HOSTNAME: "127.0.0.1" }),
    ).not.toThrow();
  });
});

describe("publicUrl", () => {
  it("puts a path on BACKCAST_BASE_URL, whatever the request's own address", () => {
    expect(publicUrl("/sign-in?next=%2F", "http://0.0.0.0:3000/x", OFF).toString()).toBe(
      "https://backcast.example.com/sign-in?next=%2F",
    );
  });

  it("keeps an absolute URL, such as a workspace's own host", () => {
    expect(publicUrl("https://acme.example.com/b/1", "http://0.0.0.0:3000", ON).toString()).toBe(
      "https://acme.example.com/b/1",
    );
  });

  it("falls back to the request's address only when BACKCAST_BASE_URL is unset", () => {
    expect(publicUrl("/sign-in", "http://localhost:3000/x", {}).toString()).toBe(
      "http://localhost:3000/sign-in",
    );
  });
});
