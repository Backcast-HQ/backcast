// The address links leave the app on (ADR 0063): the workspace's custom domain while someone is on
// it, or when a host's plugin names one, and today's otherwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts } from "../lib/custom-host.ts";
import { invitationBase, shareLinkUrl } from "../lib/workspace-links.ts";

const now = vi.hoisted(() => ({ host: "acme.example.com" }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/db.ts", () => ({ getSystemDb: () => ({}) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: now.host }) }));

const HOST = "reports.agency.example";
const ORIGIN = `https://${HOST}`;
const acme = { id: "a", slug: "acme" };
const beta = { id: "b", slug: "beta" };
const at = { host: HOST, origin: ORIGIN, workspaceId: "a", slug: "acme" };
const match = async (host: string | null) => (host === HOST ? at : null);

beforeEach(() => {
  now.host = "acme.example.com";
  vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
  vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  setCustomHosts(undefined);
});

describe("a workspace's links", () => {
  it("are where they've always been with no custom domain", async () => {
    expect(await shareLinkUrl(acme, "t")).toBe("https://app.example.com/r/t");
    expect(await invitationBase(acme)).toBe("https://acme.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
    expect(await shareLinkUrl(acme, "t")).toBe("/r/t");
    expect(await invitationBase(acme)).toBe("https://app.example.com");
  });

  it("are on the domain the person is on, for that workspace alone", async () => {
    setCustomHosts({ match, originFor: async () => null });
    now.host = HOST;
    expect(await shareLinkUrl(acme, "t")).toBe(`${ORIGIN}/r/t`);
    expect(await invitationBase(acme)).toBe(ORIGIN);
    expect(await shareLinkUrl(beta, "t")).toBe("https://app.example.com/r/t");
  });

  it("are on the domain the host names, wherever they're made", async () => {
    setCustomHosts({ match, originFor: async (id) => (id === "a" ? ORIGIN : null) });
    expect(await shareLinkUrl(acme, "t")).toBe(`${ORIGIN}/r/t`);
    expect(await invitationBase(acme)).toBe(ORIGIN);
    expect(await invitationBase(beta)).toBe("https://beta.example.com");
  });
});
