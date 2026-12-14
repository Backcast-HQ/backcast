// A workspace's hosts from the environment: the same answer in every process.
import { describe, expect, it } from "vitest";
import { operateAsOrigin, operateAsUrl, workspaceDomain } from "../src/hosts.ts";

describe("operateAsUrl", () => {
  it("is on the install's address without workspace subdomains", () => {
    expect(operateAsUrl("acme", "tok", { BACKCAST_BASE_URL: "https://b.example.com/app/" })).toBe(
      "https://b.example.com/operate-as/tok",
    );
  });

  it("is on the workspace's own host with them, keeping the scheme and port", () => {
    const env = {
      BACKCAST_BASE_URL: "https://app.example.com:8443",
      BACKCAST_WORKSPACE_DOMAIN: "example.com",
    };
    expect(operateAsUrl("acme", "tok", env)).toBe("https://acme.example.com:8443/operate-as/tok");
  });

  it("refuses no address, and plain http anywhere but this machine", () => {
    expect(() => operateAsOrigin("acme", {})).toThrow(/BACKCAST_BASE_URL/);
    expect(() => operateAsOrigin("acme", { BACKCAST_BASE_URL: "http://backcast.lan" })).toThrow(
      /https/,
    );
    for (const base of ["http://localhost:3000", "http://127.0.0.1", "http://acme.localhost"]) {
      expect(operateAsOrigin("acme", { BACKCAST_BASE_URL: base }), base).toBe(new URL(base).origin);
    }
  });

  it("refuses a workspace domain the shared host doesn't sit directly under", () => {
    const env = {
      BACKCAST_BASE_URL: "https://app.example.com",
      BACKCAST_WORKSPACE_DOMAIN: "x.com",
    };
    expect(() => workspaceDomain(env)).toThrow(/directly under/);
    expect(() => operateAsOrigin("acme", env)).toThrow(/directly under/);
  });
});
