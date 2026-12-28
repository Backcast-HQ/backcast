// The guard on every connection a connector's `ctx.http` makes (ADR 0040): which addresses count as
// public or metadata, what a self-hoster may open, and that the address checked is the address
// connected to, on the first request, on every redirect, for an address written in the URL, and
// when the name answers differently the second time (DNS rebinding). DNS is a fake resolver
// throughout.
import { createServer, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  egressPolicy,
  egressWarnings,
  GUARD_BYPASS_FLAGS,
  guardedDispatcher,
  guardedHttp,
  guardedLookup,
  isMetadataAddress,
  isPublicAddress,
  parseAddressRange,
  PrivateAddressError,
  privateAddressIn,
  type Resolve,
} from "../src/egress.ts";
import { PermanentError } from "../src/errors.ts";

describe("isPublicAddress", () => {
  it.each([
    "8.8.8.8",
    "93.184.215.14",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    // IPv6 forms of a public IPv4 address are as public as the address.
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
    "2002:808:808::1",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    // Unspecified, 0.0.0.0/8.
    ["0.0.0.0"],
    ["0.1.2.3"],
    // Private.
    ["10.0.0.1"],
    ["10.255.255.255"],
    ["172.16.0.1"],
    ["172.31.255.254"],
    ["192.168.0.1"],
    // Carrier-grade NAT, 100.64/10.
    ["100.64.0.1"],
    ["100.127.255.254"],
    // Loopback, 127/8.
    ["127.0.0.1"],
    ["127.255.0.9"],
    // Link-local, with the cloud metadata service.
    ["169.254.169.254"],
    ["169.254.0.1"],
    // Multicast, broadcast and reserved.
    ["224.0.0.1"],
    ["239.255.255.250"],
    ["240.0.0.1"],
    ["255.255.255.255"],
    ["192.0.0.8"],
    ["192.0.2.1"],
    ["198.18.0.1"],
    ["198.51.100.1"],
    ["203.0.113.10"],
    // IPv6 unspecified, loopback, link-local, unique local, multicast, documentation.
    ["::"],
    ["::1"],
    ["fe80::1"],
    ["febf::1"],
    ["fc00::1"],
    ["fd12:3456::1"],
    ["ff02::1"],
    ["2001:db8::1"],
    ["100::1"],
    // Outside global unicast, 2000::/3.
    ["4000::1"],
    // IPv4-mapped, ::ffff:0:0/96, in both spellings.
    ["::ffff:127.0.0.1"],
    ["::ffff:7f00:1"],
    ["::ffff:a9fe:a9fe"],
    ["::ffff:169.254.169.254"],
    ["::ffff:10.0.0.1"],
    ["::ffff:192.168.1.1"],
    ["::ffff:100.64.0.1"],
    ["::ffff:0.0.0.0"],
    // IPv4-compatible, ::/96.
    ["::127.0.0.1"],
    ["::7f00:1"],
    ["::a9fe:a9fe"],
    ["::a00:1"],
    // IPv4-translated, ::ffff:0:0:0/96.
    ["::ffff:0:7f00:1"],
    ["::ffff:0:a9fe:a9fe"],
    // NAT64, 64:ff9b::/96, carrying a private address, and NAT64 for local use, 64:ff9b:1::/48.
    ["64:ff9b::7f00:1"],
    ["64:ff9b::a9fe:a9fe"],
    ["64:ff9b::10.0.0.1"],
    ["64:ff9b::c0a8:101"],
    ["64:ff9b:1::808:808"],
    // 6to4, 2002::/16, carrying a private address.
    ["2002:7f00:1::"],
    ["2002:a9fe:a9fe::1"],
    ["2002:a00:1::"],
    ["2002:c0a8:101::1"],
    ["2002:6440:1::"],
    // Teredo, 2001::/32, whose IPv4 address is hidden.
    ["2001::1"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2"],
    // Bracketed and malformed.
    ["[::1]"],
    ["not an address"],
    [""],
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("isMetadataAddress", () => {
  it.each([
    "169.254.169.254",
    "169.254.0.1",
    "fd00:ec2::254",
    "::ffff:169.254.169.254",
    "::169.254.169.254",
    "64:ff9b::a9fe:a9fe",
    "2002:a9fe:a9fe::1",
    "[fd00:ec2::254]",
    "fd20:ce::254",
    "100.100.100.200",
    "::ffff:100.100.100.200",
    "64:ff9b::6464:64c8",
    "192.0.0.192",
    "168.63.129.16",
    "64:ff9b:1:a9fe:a9:fe00::",
    "64:ff9b:1:a9:fe:a9fe::",
    "64:ff9b:1:abcd:a9:fea9:fe00:0",
  ])("refuses %s", (address) => {
    expect(isMetadataAddress(address)).toBe(true);
  });

  it.each(["127.0.0.1", "10.0.0.5", "192.168.1.2", "8.8.8.8", "::1", "2001:4860::8888", "x"])(
    "passes %s",
    (address) => {
      expect(isMetadataAddress(address)).toBe(false);
    },
  );
});

describe("egressPolicy", () => {
  it("allows public addresses only by default, and never metadata", () => {
    const { allows, opened } = egressPolicy({});
    expect(opened).toBe(false);
    expect(allows("8.8.8.8")).toBe(true);
    expect(allows("2606:4700:4700::1111")).toBe(true);
    for (const a of ["10.0.0.5", "127.0.0.1", "::1", "::ffff:192.168.1.20", "169.254.169.254"]) {
      expect(allows(a)).toBe(false);
    }
    // Azure's WireServer is in public address space, and still refused.
    expect(isPublicAddress("168.63.129.16")).toBe(true);
    expect(allows("168.63.129.16")).toBe(false);
  });

  it("opens only the addresses and ranges a self-hoster lists", () => {
    const { allows, opened } = egressPolicy({
      BACKCAST_EGRESS_ALLOW: " 192.168.1.20, 10.0.5.0/24 ,fd12:3456::/32,127.0.0.1",
    });
    expect(opened).toBe(true);
    for (const a of ["192.168.1.20", "10.0.5.1", "10.0.5.255", "fd12:3456::9", "127.0.0.1"]) {
      expect(allows(a)).toBe(true);
    }
    // An IPv4-mapped IPv6 address is the IPv4 address it carries.
    expect(allows("::ffff:192.168.1.20")).toBe(true);
    for (const a of ["192.168.1.21", "10.0.6.1", "fd12:3457::1", "127.0.0.2", "::1", "x"]) {
      expect(allows(a)).toBe(false);
    }
    expect(allows("8.8.8.8")).toBe(true);
  });

  it("never opens a metadata address, even listed", () => {
    const { allows } = egressPolicy({
      BACKCAST_EGRESS_ALLOW: "169.254.169.254,169.254.0.0/16,168.63.129.16,fd00:ec2::254",
    });
    for (const a of ["169.254.169.254", "169.254.1.1", "168.63.129.16", "fd00:ec2::254"]) {
      expect(allows(a)).toBe(false);
    }
  });

  it("reads the deprecated CSV setting as every address but metadata", () => {
    const { allows, opened } = egressPolicy({ BACKCAST_CSV_ALLOW_PRIVATE: "on" });
    expect(opened).toBe(true);
    expect(allows("10.0.0.5")).toBe(true);
    expect(allows("::1")).toBe(true);
    expect(allows("169.254.169.254")).toBe(false);
    expect(egressPolicy({ BACKCAST_CSV_ALLOW_PRIVATE: "true" }).opened).toBe(false);
    expect(egressPolicy({ BACKCAST_CSV_ALLOW_PRIVATE: "off" }).opened).toBe(false);
  });

  it.each(["nas.lan", "10.1", "0x0a000001", "10.0.0.0/33", "fd00::/129", "10.0.0.0/8/8", "10.0/8"])(
    "refuses the entry %s, naming it",
    (entry) => {
      expect(() => egressPolicy({ BACKCAST_EGRESS_ALLOW: `8.8.8.8,${entry}` })).toThrow(
        `"${entry}"`,
      );
    },
  );
});

describe("parseAddressRange", () => {
  it("reads an address or a CIDR range, IPv4 or IPv6, and tests addresses against it", () => {
    const one = parseAddressRange("127.0.0.1");
    expect(one?.("127.0.0.1")).toBe(true);
    expect(one?.("::ffff:127.0.0.1")).toBe(true);
    expect(one?.("127.0.0.2")).toBe(false);
    const v6 = parseAddressRange("fd12::/16");
    expect(v6?.("[fd12::1]")).toBe(true);
    expect(v6?.("fd13::1")).toBe(false);
    expect(v6?.("10.0.0.1")).toBe(false);
    expect(v6?.("not an address")).toBe(false);
  });

  it.each(["nas.lan", "10.1", "10.0.0.0/33", "fd00::/129", "10.0.0.0/8/8", ""])(
    "reads %s as no range",
    (entry) => {
      expect(parseAddressRange(entry)).toBeNull();
    },
  );
});

describe("egressWarnings", () => {
  it("warns about the deprecated setting and stops on a bad entry", () => {
    expect(egressWarnings({})).toEqual([]);
    expect(egressWarnings({ BACKCAST_EGRESS_ALLOW: "10.0.0.0/8" })).toEqual([]);
    expect(egressWarnings({ BACKCAST_CSV_ALLOW_PRIVATE: "on" })).toEqual([
      expect.stringContaining("BACKCAST_EGRESS_ALLOW"),
    ]);
    expect(() => egressWarnings({ BACKCAST_EGRESS_ALLOW: "nas.lan" })).toThrow(/nas\.lan/);
  });

  it("stops production when an e2e flag that bypasses the guard is on", () => {
    expect(GUARD_BYPASS_FLAGS).toContain("BACKCAST_E2E_FAKE_GOOGLE");
    for (const flag of GUARD_BYPASS_FLAGS) {
      expect(() => egressWarnings({ [flag]: "on", NODE_ENV: "production" })).toThrow(flag);
      // Outside production the flag is the browser checks' to use, and off is fine anywhere.
      expect(egressWarnings({ [flag]: "on", NODE_ENV: "development" })).toEqual([]);
      expect(egressWarnings({ [flag]: "on" })).toEqual([]);
      expect(egressWarnings({ [flag]: "off", NODE_ENV: "production" })).toEqual([]);
    }
  });
});

/** A fake resolver that answers each lookup with the next of `answers`, and counts lookups. */
function resolver(...answers: string[][]): Resolve & { calls: string[] } {
  const calls: string[] = [];
  const resolve = async (host: string) => {
    const next = answers[Math.min(calls.length, answers.length - 1)] ?? [];
    calls.push(host);
    return next.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  return Object.assign(resolve, { calls });
}

function lookupOnce(
  lookup: ReturnType<typeof guardedLookup>,
  options: { all?: boolean; family?: number },
) {
  return new Promise<{ error: Error | null; address: unknown; family: number | undefined }>(
    (done) => {
      lookup("files.example.com", options, (error, address, family) =>
        done({ error, address, family }),
      );
    },
  );
}

describe("guardedLookup", () => {
  it("hands the socket the addresses it checked", async () => {
    const lookup = guardedLookup(resolver(["93.184.215.14", "2606:4700::1"]));
    expect(await lookupOnce(lookup, { all: true })).toEqual({
      error: null,
      address: [
        { address: "93.184.215.14", family: 4 },
        { address: "2606:4700::1", family: 6 },
      ],
      family: undefined,
    });
    expect(await lookupOnce(lookup, { family: 6 })).toMatchObject({
      address: "2606:4700::1",
      family: 6,
    });
  });

  it("refuses a name if any of its addresses isn't public", async () => {
    for (const inner of ["10.0.0.5", "169.254.169.254", "::1", "fd00::5", "::ffff:a9fe:a9fe"]) {
      const { error } = await lookupOnce(guardedLookup(resolver(["93.184.215.14", inner])), {
        all: true,
      });
      expect(error).toBeInstanceOf(PrivateAddressError);
      expect(error).toMatchObject({ host: "files.example.com", address: inner });
    }
  });

  it("allows any address when the policy does", async () => {
    const lookup = guardedLookup(resolver(["192.168.1.20"]), () => true);
    expect(await lookupOnce(lookup, {})).toMatchObject({ error: null, address: "192.168.1.20" });
  });

  it("passes on a name that doesn't resolve", async () => {
    const failing: Resolve = async () => {
      throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    };
    const { error } = await lookupOnce(guardedLookup(failing), { all: true });
    expect(error).toMatchObject({ code: "ENOTFOUND" });
  });
});

/** A fake resolver that answers by host name, and records each lookup. */
function byHost(answers: Record<string, string>): Resolve & { calls: string[] } {
  const calls: string[] = [];
  const resolve = async (host: string) => {
    calls.push(host);
    const address = answers[host];
    if (!address) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    }
    return [{ address, family: address.includes(":") ? 6 : 4 }];
  };
  return Object.assign(resolve, { calls });
}

describe("guardedHttp, on real sockets", () => {
  let server: Server;
  let port = 0;
  const hits: string[] = [];
  const bodies: string[] = [];
  const auth: (string | undefined)[] = [];
  const apiKeys: (string | string[] | undefined)[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(`${req.socket.localAddress} ${req.headers.host} ${req.url}`);
      auth.push(req.headers.authorization);
      apiKeys.push(req.headers["x-api-key"]);
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        bodies.push(body);
        const to = /^\/to\/(.+)$/.exec(req.url ?? "");
        if (to?.[1]) {
          res.writeHead(302, { location: decodeURIComponent(to[1]) }).end();
          return;
        }
        if (req.url === "/loop") {
          res.writeHead(307, { location: "/loop" }).end();
          return;
        }
        res.end("Date,Spend\n");
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => new Promise<void>((done) => server.close(() => done())));
  afterEach(() => vi.unstubAllGlobals());

  // 127.0.0.1 stands in for a public address throughout: the policy allows it and nothing else.
  const onlyHere = (a: string) => a === "127.0.0.1";
  const pool = (resolve: Resolve) => guardedDispatcher({ resolve, allow: onlyHere });
  const refusal = async (promise: Promise<unknown>) => {
    const failed = await promise.catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(PermanentError);
    return privateAddressIn(failed);
  };

  it("refuses a name that resolves to a private address before connecting", async () => {
    const before = hits.length;
    const dispatcher = guardedDispatcher({ resolve: resolver(["127.0.0.1"]) });
    const failed = guardedHttp({ dispatcher })(new Request(`http://files.example.com:${port}/a`));
    expect(await refusal(failed)).toMatchObject({
      host: "files.example.com",
      address: "127.0.0.1",
    });
    expect(hits.length).toBe(before);
    await dispatcher.close();
  });

  it("offers HTTP/1.1 alone over TLS, not HTTP/2", async () => {
    let hello = "";
    const tls = createTcpServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", (data) => {
        hello = data.toString("latin1");
        socket.destroy();
      });
    });
    await new Promise<void>((done) => tls.listen(0, "127.0.0.1", done));
    const at = (tls.address() as AddressInfo).port;
    const dispatcher = pool(resolver(["127.0.0.1"]));
    const failed = guardedHttp({ dispatcher })(new Request(`https://files.example.com:${at}/a`));
    await expect(failed).rejects.toThrow();
    await dispatcher.close();
    // The names in the client's first message: a length byte, then the protocol.
    expect(hello).toContain("\x08http/1.1");
    expect(hello).not.toContain("\x02h2");
    await new Promise<void>((done) => tls.close(() => done()));
  });

  it("connects only to the address it checked when the name rebinds", async () => {
    // The name answers 127.0.0.1 first, and 127.0.0.2 after: a guard that checked one answer and
    // then let the socket look the name up again would connect to the second.
    const dns = resolver(["127.0.0.1"], ["127.0.0.2"]);
    const dispatcher = pool(dns);
    const before = hits.length;
    const res = await guardedHttp({ dispatcher })(
      new Request(`http://rebind.example.com:${port}/a`),
    );
    expect(await res.text()).toBe("Date,Spend\n");
    // One lookup, and the connection went to the address it answered.
    expect(dns.calls).toEqual(["rebind.example.com"]);
    expect(hits.slice(before)).toEqual([`127.0.0.1 rebind.example.com:${port} /a`]);
    // A new connection looks the name up again, and is checked again: the rebound answer is
    // refused at the socket, before anything is sent.
    await dispatcher.close();
    const fresh = pool(dns);
    const failed = guardedHttp({ dispatcher: fresh })(
      new Request(`http://rebind.example.com:${port}/b`),
    );
    expect(await refusal(failed)).toMatchObject({ address: "127.0.0.2" });
    expect(dns.calls).toEqual(["rebind.example.com", "rebind.example.com"]);
    expect(hits.length).toBe(before + 1);
    await fresh.close();
  });

  it("checks an address written in the URL, which a socket never looks up", async () => {
    const dns = resolver([]);
    const dispatcher = guardedDispatcher({ resolve: dns });
    const before = hits.length;
    for (const url of [
      `http://127.0.0.1:${port}/a`,
      `http://[::ffff:7f00:1]:${port}/a`,
      `http://[::1]:${port}/a`,
    ]) {
      expect(await refusal(guardedHttp({ dispatcher })(new Request(url)))).toBeInstanceOf(
        PrivateAddressError,
      );
    }
    expect(hits.length).toBe(before);
    expect(dns.calls).toEqual([]);
    await dispatcher.close();
  });

  it("checks every redirect hop it follows: to a name, and to an address in the URL", async () => {
    const dns = byHost({
      "files.example.com": "127.0.0.1",
      "inner.example.net": "10.0.0.5",
    });
    const dispatcher = pool(dns);
    const http = guardedHttp({ dispatcher });
    const before = hits.length;
    const hop = (to: string) =>
      new Request(`http://files.example.com:${port}/to/${encodeURIComponent(to)}`);
    // A name that leads somewhere private.
    expect(await refusal(http(hop(`http://inner.example.net:${port}/secret`)))).toMatchObject({
      host: "inner.example.net",
      address: "10.0.0.5",
    });
    // An address written in the Location, which no lookup sees. 127.0.0.2 isn't allowed: refused
    // before connecting, not left to fail at the socket.
    expect(await refusal(http(hop(`http://127.0.0.2:${port}/secret`)))).toMatchObject({
      address: "127.0.0.2",
    });
    // Metadata, by address.
    expect(await refusal(http(hop("http://169.254.169.254/latest/meta-data/")))).toMatchObject({
      address: "169.254.169.254",
    });
    // Only the first hop of each reached the server.
    expect(hits.slice(before).every((h) => h.includes(" /to/"))).toBe(true);
    expect(hits.length).toBe(before + 3);
    await dispatcher.close();
  });

  it("follows an allowed redirect, dropping Authorization on the way to another origin", async () => {
    const dns = byHost({ "files.example.com": "127.0.0.1", "cdn.example.com": "127.0.0.1" });
    const dispatcher = pool(dns);
    const before = auth.length;
    const next = encodeURIComponent(`http://cdn.example.com:${port}/a`);
    const res = await guardedHttp({ dispatcher })(
      new Request(`http://files.example.com:${port}/to/${next}`, {
        headers: { Authorization: "Bearer x" },
      }),
    );
    expect(await res.text()).toBe("Date,Spend\n");
    expect(auth.slice(before)).toEqual(["Bearer x", undefined]);
    await dispatcher.close();
  });

  it("drops a platform's own credential headers on the way to another origin, not within one", async () => {
    const dns = byHost({ "api.example.com": "127.0.0.1", "elsewhere.example.org": "127.0.0.1" });
    const dispatcher = pool(dns);
    const http = guardedHttp({ dispatcher });
    const send = (to: string) =>
      http(
        new Request(`http://api.example.com:${port}/to/${encodeURIComponent(to)}`, {
          headers: { "X-Api-Key": "k", Accept: "text/csv" },
        }),
      );
    let before = apiKeys.length;
    const same = await send("/a");
    expect(await same.text()).toBe("Date,Spend\n");
    expect(apiKeys.slice(before)).toEqual(["k", "k"]);
    before = apiKeys.length;
    const other = await send(`http://elsewhere.example.org:${port}/a`);
    expect(await other.text()).toBe("Date,Spend\n");
    expect(apiKeys.slice(before)).toEqual(["k", undefined]);
    await dispatcher.close();
  });

  it("refuses a redirect when the request says so, and stops after 20", async () => {
    const dispatcher = pool(byHost({ "api.example.com": "127.0.0.1" }));
    const http = guardedHttp({ dispatcher });
    await expect(
      http(new Request(`http://api.example.com:${port}/to/%2Fa`, { redirect: "error" })),
    ).rejects.toThrow(/redirected/);
    const before = hits.length;
    await expect(http(new Request(`http://api.example.com:${port}/loop`))).rejects.toThrow(
      /more than 20 redirects/,
    );
    expect(hits.length - before).toBe(21);
    await dispatcher.close();
  });

  it("leaves a manual redirect to the caller, and sends a body", async () => {
    const dispatcher = pool(byHost({ "api.example.com": "127.0.0.1" }));
    const http = guardedHttp({ dispatcher });
    const res = await http(
      new Request(`http://api.example.com:${port}/to/${encodeURIComponent("/next")}`, {
        redirect: "manual",
      }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/next");
    const before = bodies.length;
    const posted = await http(
      new Request(`http://api.example.com:${port}/a`, { method: "POST", body: "{}" }),
    );
    await posted.text();
    expect(bodies.slice(before)).toEqual(["{}"]);
    await dispatcher.close();
  });

  it("never sends through the global fetch, which a framework may wrap", async () => {
    const global = vi.fn(async () => new Response("wrapped"));
    vi.stubGlobal("fetch", global);
    const dispatcher = pool(byHost({ "files.example.com": "127.0.0.1" }));
    const res = await guardedHttp({ dispatcher })(
      new Request(`http://files.example.com:${port}/a`),
    );
    expect(await res.text()).toBe("Date,Spend\n");
    expect(global).not.toHaveBeenCalled();
    await dispatcher.close();
  });

  it("passes on any other network failure as it is", async () => {
    const dispatcher = pool(byHost({}));
    const failed = await guardedHttp({ dispatcher })(
      new Request("http://nowhere.example.com/a"),
    ).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).not.toBeInstanceOf(PermanentError);
    expect(privateAddressIn(failed)).toBeNull();
    await dispatcher.close();
  });
});
