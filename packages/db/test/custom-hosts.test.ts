// Whose domain a request is on (ADR 0063: customHostMatcher): which Host headers are asked about,
// what's taken from a plugin's answer, how long it's kept, and that not knowing is never "nobody's".
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOM_HOST_ANSWER_MS,
  CUSTOM_HOST_STALE_MS,
  CustomHostError,
  customHostMatcher,
  customHostName,
  type CustomHostDeps,
} from "../src/index.ts";

const ENV = {
  BACKCAST_BASE_URL: "https://app.example.com",
  BACKCAST_WORKSPACE_DOMAIN: "example.com",
};
const HOST = "reports.agency.example";
const A = randomUUID();
const answer = { workspaceId: A, origin: `https://${HOST}` };
const FOUND = { host: HOST, origin: `https://${HOST}`, workspaceId: A, slug: "acme" };

function matcher(ask: (host: string) => unknown, over: Partial<CustomHostDeps> = {}) {
  const clock = { now: 0 };
  const asked = vi.fn(async (host: string) => ask(host));
  const onError = vi.fn();
  // Stands in for the workspace's row: only A exists.
  const tenant = {
    withWorkspace: async (id: string) => (id === A ? [{ slug: "acme" }] : []),
  } as unknown as ReturnType<CustomHostDeps["tenant"]>;
  const hosts = customHostMatcher({
    ask: asked,
    tenant: () => tenant,
    onError,
    env: ENV,
    now: () => clock.now,
    ...over,
  });
  return { hosts, asked, onError, clock };
}

afterEach(() => vi.restoreAllMocks());

describe("the hosts asked about", () => {
  it("are DNS names outside the install's own", () => {
    expect(customHostName(HOST, ENV)).toBe(HOST);
    expect(customHostName("Reports.Agency.Example:8443", ENV)).toBe(HOST);
    expect(customHostName(`${HOST}.`, ENV)).toBe(HOST);
    expect(customHostName("xn--bcher-kva.example", ENV)).toBe("xn--bcher-kva.example");
    // Ends like the domain, but isn't under it.
    expect(customHostName("notexample.com", ENV)).toBe("notexample.com");
  });

  it("are never the install's, an address, a single label or anything malformed", async () => {
    const { hosts, asked } = matcher(() => answer);
    for (const host of [
      null,
      "",
      "app.example.com",
      "APP.example.com:443",
      "example.com",
      "acme.example.com",
      "a.b.example.com",
      "localhost:3000",
      "web",
      "127.0.0.1",
      "10.1.2.3:3000",
      "[::1]:3000",
      "1.2.3",
      "reports.agency.example/../x",
      "reports.agency.example@evil.example",
      "user:pass@reports.agency.example",
      "reports..example",
      "-x.example",
      "reports.agency.example,app.example.com",
      "reports.agency.example\nx",
      "bücher.example",
      `${"a".repeat(64)}.example`,
      `${"a.".repeat(130)}example`,
    ]) {
      expect(await hosts.match(host), String(host)).toBeNull();
    }
    expect(asked).not.toHaveBeenCalled();
    // Without workspace subdomains, only the install's own address is left out.
    const one = { BACKCAST_BASE_URL: "https://backcast.agency.example" };
    expect(customHostName("backcast.agency.example", one)).toBeNull();
    expect(customHostName(HOST, one)).toBe(HOST);
  });
});

describe("a plugin's answer", () => {
  it("is a workspace that exists, on the host asked about", async () => {
    const { hosts, asked } = matcher(() => answer);
    expect(await hosts.match(`${HOST}:443`)).toEqual(FOUND);
    expect(asked).toHaveBeenCalledWith(HOST);
    const { hosts: none } = matcher(() => null);
    expect(await none.match(HOST)).toBeNull();
  });

  it("counts as a failure when it's anything else, so nothing can be sent elsewhere", async () => {
    for (const bad of [
      { ...answer, origin: "https://evil.example" },
      { ...answer, origin: `https://${HOST}.evil.example` },
      { ...answer, origin: `https://x@${HOST}` },
      { ...answer, origin: `https://${HOST}/path` },
      { ...answer, origin: `https://${HOST}?x=1` },
      { ...answer, origin: `http://${HOST}` },
      { ...answer, origin: `javascript://${HOST}` },
      { ...answer, origin: "https://app.example.com" },
      { ...answer, origin: undefined },
      { ...answer, workspaceId: "acme" },
      { ...answer, workspaceId: randomUUID() },
      { origin: answer.origin },
      true,
      "x",
    ]) {
      const { hosts, onError } = matcher(() => bad);
      await expect(hosts.match(HOST), JSON.stringify(bad)).rejects.toThrow(CustomHostError);
      expect(onError).toHaveBeenCalledOnce();
    }
  });

  it("may be plain http only on an install that is", async () => {
    const http = { ...answer, origin: `http://${HOST}:3418` };
    const env = { BACKCAST_BASE_URL: "http://app.example.com:3418" };
    const { hosts } = matcher(() => http, { env });
    expect(await hosts.match(HOST)).toMatchObject({ origin: `http://${HOST}:3418` });
  });
});

describe("keeping an answer", () => {
  it("asks once a minute, for a yes and a no, and once for requests together", async () => {
    let is: unknown = answer;
    const { hosts, asked, clock } = matcher(() => is);
    await Promise.all([hosts.match(HOST), hosts.match(HOST), hosts.match(HOST.toUpperCase())]);
    clock.now = CUSTOM_HOST_ANSWER_MS - 1;
    is = null;
    expect(await hosts.match(HOST)).toEqual(FOUND);
    expect(asked).toHaveBeenCalledTimes(1);
    clock.now = CUSTOM_HOST_ANSWER_MS;
    // The domain is no longer the workspace's: over within the minute.
    expect(await hosts.match(HOST)).toBeNull();
    clock.now += CUSTOM_HOST_ANSWER_MS - 1;
    is = answer;
    expect(await hosts.match(HOST)).toBeNull();
    expect(asked).toHaveBeenCalledTimes(2);
    clock.now += 1;
    expect(await hosts.match(HOST)).toEqual(FOUND);
  });

  it("doesn't let made-up names push out a real one, or grow without end", async () => {
    const { hosts, asked } = matcher((host) => (host === HOST ? answer : null));
    await hosts.match(HOST);
    for (let i = 0; i < 5_001; i++) await hosts.match(`x${i}.evil.example`);
    asked.mockClear();
    expect(await hosts.match(HOST)).toEqual(FOUND);
    await hosts.match("x5000.evil.example");
    expect(asked).not.toHaveBeenCalled();
    // The oldest made-up one is gone.
    await hosts.match("x0.evil.example");
    expect(asked).toHaveBeenCalledOnce();
  });

  it("refuses when it can't tell, and asks again after a few seconds", async () => {
    let up = false;
    const { hosts, asked, clock } = matcher(() => {
      if (!up) throw new Error("down");
      return answer;
    });
    await expect(hosts.match(HOST)).rejects.toThrow(CustomHostError);
    await expect(hosts.match(HOST)).rejects.toThrow(CustomHostError);
    expect(asked).toHaveBeenCalledTimes(1);
    up = true;
    clock.now = 5_000;
    expect(await hosts.match(HOST)).toEqual(FOUND);
  });

  it("lets the last answer stand in for a while, then refuses", async () => {
    let up = true;
    const { hosts, clock } = matcher(() => {
      if (!up) throw new Error("down");
      return answer;
    });
    await hosts.match(HOST);
    up = false;
    const over = CUSTOM_HOST_ANSWER_MS + CUSTOM_HOST_STALE_MS;
    for (clock.now = CUSTOM_HOST_ANSWER_MS; clock.now < over; clock.now += 30_000) {
      expect(await hosts.match(HOST)).toEqual(FOUND);
    }
    clock.now = over;
    await expect(hosts.match(HOST)).rejects.toThrow(CustomHostError);
    // A failure is never the answer that stands in.
    clock.now += 5_000;
    await expect(hosts.match(HOST)).rejects.toThrow(CustomHostError);
  });
});

describe("a workspace's own origin", () => {
  it("is used only where customHost agrees it's that workspace's", async () => {
    const askOrigin = vi.fn(async (): Promise<unknown> => `https://${HOST}`);
    const { hosts } = matcher(() => answer, { askOrigin });
    expect(await hosts.originFor(A)).toBe(`https://${HOST}`);
    expect(askOrigin).toHaveBeenCalledWith({ id: A, slug: "acme" });

    const B = randomUUID();
    const both = {
      withWorkspace: async (id: string) => [{ slug: id === A ? "acme" : "beta" }],
    } as unknown as ReturnType<CustomHostDeps["tenant"]>;
    // B's plugin names A's domain.
    const { hosts: mixed } = matcher(() => answer, { askOrigin, tenant: () => both });
    expect(await mixed.originFor(B)).toBeNull();
    for (const bad of [null, "", "x", 7, "https://unknown.example", "https://app.example.com"]) {
      const { hosts: h } = matcher((host) => (host === HOST ? answer : null), {
        askOrigin: async () => bad,
      });
      expect(await h.originFor(A), String(bad)).toBeNull();
    }
  });

  it("is the usual address with no hook, or one that fails", async () => {
    expect(await matcher(() => answer).hosts.originFor(A)).toBeNull();
    const down = async () => Promise.reject(new Error("down"));
    const { hosts, onError } = matcher(() => answer, { askOrigin: down });
    expect(await hosts.originFor(A)).toBeNull();
    expect(onError).toHaveBeenCalledOnce();
  });
});
