// The guard on every connection a CSV link makes: which addresses count as public, and that the
// address checked is the address connected to, on the first request, on redirects, and when the
// name answers differently the second time (DNS rebinding). DNS is a fake resolver throughout.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PermanentError } from "@backcast/connectors-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  csvTransport,
  guardedDispatcher,
  guardedFetch,
  guardedLookup,
  isPublicAddress,
  PrivateAddressError,
  privateAddressIn,
  privateAllowed,
  replayHttp,
  type Resolve,
} from "../src/egress.ts";
import { guardedGet } from "../src/fetch.ts";
import { previewCsv } from "../src/index.ts";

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

describe("privateAllowed", () => {
  it("is on only when a self-hoster turns it on", () => {
    expect(privateAllowed({})).toBe(false);
    expect(privateAllowed({ BACKCAST_CSV_ALLOW_PRIVATE: "off" })).toBe(false);
    expect(privateAllowed({ BACKCAST_CSV_ALLOW_PRIVATE: "true" })).toBe(false);
    expect(privateAllowed({ BACKCAST_CSV_ALLOW_PRIVATE: "on" })).toBe(true);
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

describe("the guarded fetch, on real sockets", () => {
  let server: Server;
  let port = 0;
  const hits: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(`${req.socket.localAddress} ${req.headers.host}`);
      res.end("Date,Spend\n");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  const get = (url: string, dispatcher: ReturnType<typeof guardedDispatcher>) =>
    guardedFetch(dispatcher)(new Request(url));

  it("refuses a name that resolves to a private address before connecting", async () => {
    const before = hits.length;
    const dispatcher = guardedDispatcher({ resolve: resolver(["127.0.0.1"]) });
    const failed = await get(`http://files.example.com:${port}/a.csv`, dispatcher).catch(
      (e: unknown) => e,
    );
    expect(privateAddressIn(failed)).toMatchObject({ address: "127.0.0.1" });
    expect(hits.length).toBe(before);
    await dispatcher.close();
  });

  it("connects only to the address it checked when the name rebinds", async () => {
    // The name answers 127.0.0.1 first, and 127.0.0.2 after. Here 127.0.0.1 stands in for a
    // public address and 127.0.0.2 for a private one: a guard that checked one answer and then
    // let the socket look the name up again would connect to the second.
    const dns = resolver(["127.0.0.1"], ["127.0.0.2"]);
    const allow = (a: string) => a === "127.0.0.1";
    const dispatcher = guardedDispatcher({ resolve: dns, allow });
    const before = hits.length;
    const res = await get(`http://rebind.example.com:${port}/a.csv`, dispatcher);
    expect(await res.text()).toBe("Date,Spend\n");
    // One lookup, and the connection went to the address it answered.
    expect(dns.calls).toEqual(["rebind.example.com"]);
    expect(hits.slice(before)).toEqual([`127.0.0.1 rebind.example.com:${port}`]);
    // A new connection looks the name up again, and is checked again: the rebound answer is
    // refused at the socket, before anything is sent.
    await dispatcher.close();
    const fresh = guardedDispatcher({ resolve: dns, allow });
    const failed = await get(`http://rebind.example.com:${port}/b.csv`, fresh).catch(
      (e: unknown) => e,
    );
    expect(privateAddressIn(failed)).toMatchObject({ address: "127.0.0.2" });
    expect(dns.calls).toEqual(["rebind.example.com", "rebind.example.com"]);
    expect(hits.length).toBe(before + 1);
    await fresh.close();
  });

  it("refuses a redirect to a name that resolves to a private address", async () => {
    const dns = resolver(["10.0.0.5"]);
    const dispatcher = guardedDispatcher({ resolve: dns });
    const network = guardedFetch(dispatcher);
    const seen: string[] = [];
    // The first hop answers from here; the second goes out through the guarded fetch.
    const http = async (request: Request) => {
      seen.push(request.url);
      if (request.url === "https://files.example.com/a.csv") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://inner.example.net/a.csv" },
        });
      }
      return network(request);
    };
    await expect(
      guardedGet(http, "https://files.example.com/a.csv", {}, new AbortController().signal),
    ).rejects.toThrow(new PermanentError("the CSV URL names an address that isn't public"));
    expect(seen).toEqual(["https://files.example.com/a.csv", "https://inner.example.net/a.csv"]);
    expect(dns.calls).toEqual(["inner.example.net"]);
    await dispatcher.close();
  });
});

describe("csvTransport", () => {
  it("never sends through the platform's fetch, only a marked replay", async () => {
    const dns = resolver(["169.254.169.254"]);
    const dispatcher = guardedDispatcher({ resolve: dns });
    // The platform's fetch, or a framework's wrapper of it that drops a dispatcher: unmarked.
    let platformCalls = 0;
    const platform = async () => {
      platformCalls += 1;
      return new Response("metadata");
    };
    const failed = await csvTransport(
      platform,
      dispatcher,
    )(new Request("https://metadata.example.com/latest")).catch((e: unknown) => e);
    expect(privateAddressIn(failed)).toMatchObject({ address: "169.254.169.254" });
    expect(platformCalls).toBe(0);
    const replay = replayHttp(platform);
    expect(
      await (await csvTransport(replay, dispatcher)(new Request("https://x.example/"))).text(),
    ).toBe("metadata");
    await dispatcher.close();
  });
});

describe("guardedFetch with an address in the URL", () => {
  it("checks it itself, since a socket never looks an address up", async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits += 1;
      res.end("x");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const dns = resolver([]);
    const dispatcher = guardedDispatcher({ resolve: dns });
    for (const url of [`http://127.0.0.1:${port}/a.csv`, `http://[::ffff:7f00:1]:${port}/a.csv`]) {
      const failed = await guardedFetch(
        dispatcher,
        isPublicAddress,
      )(new Request(url)).catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(PrivateAddressError);
    }
    expect(hits).toBe(0);
    expect(dns.calls).toEqual([]);
    await dispatcher.close();
    await new Promise<void>((done) => server.close(() => done()));
  });
});

describe("the connector's reads", () => {
  it("never go through an unmarked platform http", async () => {
    // The platform's fetch: it would answer, but the connector must not send through it. The
    // guarded fetch it uses instead fails on a name that never resolves (RFC 6761).
    let platformCalls = 0;
    const platform = async () => {
      platformCalls += 1;
      return new Response("Date,Spend\n");
    };
    const failed = await previewCsv(
      { http: platform, signal: AbortSignal.timeout(10_000), credentials: {} },
      "https://files.never-resolves.invalid/a.csv",
    ).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(Error);
    expect(platformCalls).toBe(0);
  });
});
