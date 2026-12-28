// Where a connector's requests may go (ADR 0040). The web app and the worker sit next to the
// database and, on a cloud host, the metadata service, and some connectors fetch addresses a person
// typed, so every `ctx.http` the platform hands a connector reaches public addresses only, plus
// any a self-hoster lists in BACKCAST_EGRESS_ALLOW. Never cloud metadata addresses.
//
// The check is made where each connection is made, inside an undici Agent's connect step: an IP
// written in the URL is checked as is, and a name is resolved once, inside the socket's own lookup,
// so the address checked is the address connected to and a name that answers differently a moment
// later (DNS rebinding) never gets a second, unchecked lookup. Every redirect hop that opens a new
// connection passes through the same step. Requests go out through undici's own fetch, never the
// global one, which a framework may wrap and rebuild without the dispatcher (Next.js's does). TLS
// still verifies the certificate against the name in the URL.
//
// Node only: import from "@backcast/connectors-sdk/egress".
import { lookup as dnsLookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, buildConnector, type Dispatcher, fetch as undiciFetch } from "undici";
import { PermanentError } from "./errors.ts";

/** A name's addresses, as `dns.lookup` with `all: true` gives them. */
export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

/** Which addresses a connection may be made to. */
export type AddressPolicy = (address: string) => boolean;

/** What `ctx.http` is: a request in, a response out. */
export type Http = (request: Request) => Promise<Response>;

const systemResolve: Resolve = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true, order: "verbatim" }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    );
  });

/** A connection refused because the name, or the URL, led to an address the policy refuses. */
export class PrivateAddressError extends Error {
  override readonly name = "PrivateAddressError";
  readonly code = "EPRIVATEADDRESS";
  constructor(
    readonly host: string,
    readonly address: string,
  ) {
    super(`${host} leads to an address Backcast may not reach`);
  }
}

/** Whether an error, or anything in its chain of causes, is a refused address. */
export function privateAddressIn(error: unknown): PrivateAddressError | null {
  for (let e = error, depth = 0; e && depth < 8; depth++) {
    if (e instanceof PrivateAddressError) return e;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

const unbracket = (address: string) => address.replace(/^\[|\]$/g, "");

/**
 * Whether an address is on the public internet. IPv4 must be ordinary unicast: not private,
 * loopback, link-local (the cloud metadata service), unspecified, carrier-grade NAT, multicast,
 * broadcast, benchmarking, documentation or otherwise reserved. IPv6 must be global unicast
 * (2000::/3) in no special range; an IPv6 form that carries an IPv4 address (mapped,
 * compatible, translated, NAT64, 6to4) is judged by that IPv4 address, and Teredo, whose IPv4
 * address is hidden, is refused.
 */
export function isPublicAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(unbracket(address));
  } catch {
    return false;
  }
  if (parsed.kind() === "ipv4") return parsed.range() === "unicast";
  const v6 = parsed as ipaddr.IPv6;
  const embedded = embeddedIpv4(v6.toByteArray());
  if (embedded !== undefined) return embedded !== null && isPublicAddress(embedded);
  return v6.range() === "unicast" && v6.parts[0] !== undefined && v6.parts[0] >> 13 === 0b001;
}

/**
 * The IPv4 address an IPv6 address carries: a dotted address, null when it carries one that
 * can't be judged (Teredo, NAT64 local use), or undefined when it carries none.
 */
function embeddedIpv4(b: number[]): string | null | undefined {
  const v4 = (at: number) => b.slice(at, at + 4).join(".");
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  // ::a.b.c.d (compatible, which includes :: and ::1) and ::ffff:a.b.c.d (mapped).
  if (zero(0, 10) && ((b[10] === 0 && b[11] === 0) || (b[10] === 0xff && b[11] === 0xff))) {
    return v4(12);
  }
  // ::ffff:0:a.b.c.d (translated, RFC 6145).
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return v4(12);
  // 64:ff9b::a.b.c.d (NAT64, RFC 6052), and 64:ff9b:1::/48, NAT64 for local use.
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    return zero(4, 12) ? v4(12) : null;
  }
  // 2002:a.b.c.d::/48 (6to4).
  if (b[0] === 0x20 && b[1] === 0x02) return v4(2);
  // 2001::/32 (Teredo): the client's address is obfuscated, its server's could be anything.
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return null;
  return undefined;
}

/** Cloud metadata services' IPv6 addresses: AWS's and Google Cloud's. */
const METADATA_V6 = ["fd00:ec2::254", "fd20:ce::254"].map((a) =>
  ipaddr.parse(a).toNormalizedString(),
);

/** Whether an IPv4 address, as four bytes, is a metadata service's. */
function metadataV4(a: number, b: number, c: number, d: number): boolean {
  const is = (w: number, x: number, y: number, z: number) =>
    a === w && b === x && c === y && d === z;
  // 169.254.0.0/16 holds AWS's, Google's and Azure's; then Alibaba Cloud's, Oracle Cloud's older
  // one, and Azure's WireServer, which is in public address space.
  return (
    (a === 169 && b === 254) || is(100, 100, 100, 200) || is(192, 0, 0, 192) || is(168, 63, 129, 16)
  );
}

/**
 * Whether an address is a cloud metadata service's: IPv4 link-local (169.254.0.0/16), Alibaba
 * Cloud's 100.100.100.200, AWS's and Google Cloud's IPv6 ones (fd00:ec2::254, fd20:ce::254), and
 * IPv6 forms that carry one of those IPv4 addresses (mapped, compatible, NAT64, 6to4). Oracle
 * Cloud's 192.0.0.192 and Azure's WireServer 168.63.129.16 too.
 */
export function isMetadataAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(unbracket(address));
  } catch {
    return false;
  }
  if (parsed.kind() === "ipv4") {
    const [a = 0, b = 0, c = 0, d = 0] = parsed.toByteArray();
    return metadataV4(a, b, c, d);
  }
  const v6 = parsed as ipaddr.IPv6;
  if (METADATA_V6.includes(v6.toNormalizedString())) return true;
  const b = v6.toByteArray();
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => metadataV4(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);
  // ::a.b.c.d, ::ffff:a.b.c.d, ::ffff:0:a.b.c.d
  if (zero(0, 8) && v4(12)) return true;
  // 64:ff9b::a.b.c.d (NAT64), and a /96 inside 64:ff9b:1::/48 (local-use NAT64)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && v4(12)) return true;
  // The other prefix lengths 64:ff9b:1::/48 may be carved into, each placing the address as
  // RFC 6052 says: /48 in bytes 6-7 and 9-10, /56 in 7 and 9-11, /64 in 9-12.
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0 && b[5] === 1) {
    const at = (i: number) => b[i] ?? 0;
    for (const [w, x, y, z] of [
      [6, 7, 9, 10],
      [7, 9, 10, 11],
      [9, 10, 11, 12],
    ] as const) {
      if (metadataV4(at(w), at(x), at(y), at(z))) return true;
    }
  }
  // 2002:a.b.c.d::/48 (6to4)
  if (b[0] === 0x20 && b[1] === 0x02 && v4(2)) return true;
  return false;
}

/** Whether an address is in a range: true or false, and false for anything that isn't an IP. */
export type AddressRange = (address: string) => boolean;

/**
 * An allowlist entry as a range: an IPv4 or IPv6 address, or a CIDR range such as `10.0.5.0/24`
 * (an address alone is a range of one). Null if it's neither. IPv4 must be written in four decimal
 * parts. An IPv4-mapped IPv6 address is matched as its IPv4 address. BACKCAST_EGRESS_ALLOW's
 * entries are read with it, and so are the AI package's (ADR 0024).
 */
export function parseAddressRange(entry: string): AddressRange | null {
  const [address = "", bits, ...rest] = entry.split("/");
  if (rest.length > 0) return null;
  // Four-part decimal IPv4 only: ipaddr.js would also read "10.1" or "0x0a000001".
  const v4 = ipaddr.IPv4.isValidFourPartDecimal(address);
  if (!v4 && !ipaddr.IPv6.isValid(address)) return null;
  const net = ipaddr.parse(address);
  const max = v4 ? 32 : 128;
  if (bits !== undefined && (!/^\d{1,3}$/.test(bits) || Number(bits) > max)) return null;
  const prefix = bits === undefined ? max : Number(bits);
  return (candidate) => {
    let parsed: ipaddr.IPv4 | ipaddr.IPv6;
    try {
      parsed = ipaddr.process(unbracket(candidate));
    } catch {
      return false;
    }
    return net.kind() === parsed.kind() && parsed.match(net, prefix);
  };
}

/** Where connectors may connect: the policy, and whether a self-hoster opened anything private. */
export interface EgressPolicy {
  /** Whether a connection may be made to an address. */
  allows: AddressPolicy;
  /**
   * Whether BACKCAST_EGRESS_ALLOW (or the deprecated BACKCAST_CSV_ALLOW_PRIVATE) lets connectors
   * reach any address that isn't public. When it does, a name that only means something on a
   * local network is left to the address check rather than refused by its look.
   */
  opened: boolean;
}

/**
 * The connectors' policy, from the environment: public addresses, and those a self-hoster lists
 * in BACKCAST_EGRESS_ALLOW (comma-separated addresses and CIDR ranges, IPv4 or IPv6), never a
 * cloud metadata address. BACKCAST_CSV_ALLOW_PRIVATE=on, deprecated, allows every address but
 * those. Throws, naming the entry, if an entry is neither an address nor a range.
 */
export function egressPolicy(env: Record<string, string | undefined> = process.env): EgressPolicy {
  const ranges: AddressRange[] = [];
  for (const raw of (env.BACKCAST_EGRESS_ALLOW ?? "").split(",")) {
    const entry = raw.trim();
    if (!entry) continue;
    const range = parseAddressRange(entry);
    if (!range) {
      throw new Error(
        `BACKCAST_EGRESS_ALLOW has an entry that isn't an IP address or CIDR range: "${entry}"`,
      );
    }
    ranges.push(range);
  }
  const legacy = env.BACKCAST_CSV_ALLOW_PRIVATE === "on";
  const listed = (address: string) => legacy || ranges.some((inRange) => inRange(address));
  return {
    allows: (address) =>
      !isMetadataAddress(address) && (isPublicAddress(address) || listed(address)),
    opened: legacy || ranges.length > 0,
  };
}

/**
 * Settings for browser checks that send some connector requests past the guard, to stand-ins.
 * Each is ignored outside `next dev`, and refused outright in production (`egressWarnings`).
 */
export const GUARD_BYPASS_FLAGS = ["BACKCAST_E2E_FAKE_GOOGLE"] as const;

/**
 * What a self-hoster should hear about the egress settings at startup. Throws, as `egressPolicy`
 * does, on an entry that isn't an address or range, so a typo stops startup rather than every
 * sync, and on an e2e flag that bypasses the guard (`GUARD_BYPASS_FLAGS`) turned on in production.
 */
export function egressWarnings(env: Record<string, string | undefined> = process.env): string[] {
  egressPolicy(env);
  if (env.NODE_ENV === "production") {
    const on = GUARD_BYPASS_FLAGS.filter((flag) => env[flag] === "on");
    if (on.length > 0) {
      throw new Error(
        `${on.join(", ")} is for browser checks only and must not be on in production: unset it`,
      );
    }
  }
  return env.BACKCAST_CSV_ALLOW_PRIVATE === "on"
    ? [
        "BACKCAST_CSV_ALLOW_PRIVATE is deprecated and lets connectors reach every private address. List the addresses they need in BACKCAST_EGRESS_ALLOW instead.",
      ]
    : [];
}

/**
 * A socket lookup that resolves the name once, refuses it unless every address it answers passes
 * the policy, and hands the socket only the addresses it checked, so the socket connects to
 * nothing else.
 */
export function guardedLookup(
  resolve: Resolve = systemResolve,
  allow: AddressPolicy = isPublicAddress,
): LookupFunction {
  return (hostname, options, callback) => {
    const fail = callback as (error: Error) => void;
    resolve(hostname).then(
      (answers) => {
        const inner = answers.find((a) => !allow(a.address));
        if (inner) return fail(new PrivateAddressError(hostname, inner.address));
        const family = options.family === 4 || options.family === 6 ? options.family : 0;
        const usable = family ? answers.filter((a) => a.family === family) : answers;
        const first = usable[0];
        if (!first) {
          return fail(
            Object.assign(new Error(`no address for ${hostname}`), { code: "ENOTFOUND" }),
          );
        }
        if (options.all) callback(null, usable);
        else callback(null, first.address, first.family);
      },
      (error: Error) => fail(error),
    );
  };
}

/**
 * A connection pool whose every new connection is checked: an IP written in the URL against the
 * policy (a socket never looks one up), a name through `guardedLookup`. It never uses a proxy, and
 * keeps to HTTP/1.1, which is what every connector has been run against.
 */
export function guardedDispatcher(
  opts: { resolve?: Resolve; allow?: AddressPolicy } = {},
): Dispatcher {
  const allow = opts.allow ?? isPublicAddress;
  const connect = buildConnector({
    lookup: guardedLookup(opts.resolve, allow),
    allowH2: false,
  });
  return new Agent({
    allowH2: false,
    connect: (options, callback) => {
      const literal = unbracket(options.hostname);
      if (isIP(literal) && !allow(literal)) {
        callback(new PrivateAddressError(options.hostname, literal), null);
        return;
      }
      connect(options, callback);
    },
  });
}

let shared: Dispatcher | undefined;

/** Redirects a connector's request follows before giving up, as fetch does. */
const MAX_REDIRECTS = 20;

/**
 * Request headers that may follow a redirect to another origin. Everything else is dropped there:
 * platforms send credentials in headers of their own (`X-Shopify-Access-Token`, `Amazon-Advertising-
 * API-ClientId`, API key headers), which fetch would forward, since it only drops `Authorization`.
 */
const CROSS_ORIGIN_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "content-language",
  "content-type",
  "user-agent",
]);

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * The `ctx.http` the platform hands every connector: requests sent with undici's own fetch through
 * a guarded pool, honoring the request's method, headers, body, signal and redirect mode. Redirects
 * are followed here, not by undici: each hop opens its connection through the same guard, and a hop
 * to another origin (or scheme) keeps only plain content headers, so no credential header reaches a
 * host the connector didn't name. A refused address throws `PermanentError`, with the
 * `PrivateAddressError` in its causes. `dispatcher` is for tests; by default, one pool per process
 * with the environment's policy.
 */
export function guardedHttp(opts: { dispatcher?: Dispatcher } = {}): Http {
  return async (request) => {
    const dispatcher =
      opts.dispatcher ?? (shared ??= guardedDispatcher({ allow: egressPolicy().allows }));
    let method = request.method;
    let body: ArrayBuffer | undefined =
      method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
    let headers: [string, string][] = [...request.headers];
    let url = new URL(request.url);
    try {
      for (let hops = 0; ; hops += 1) {
        const res = await undiciFetch(url, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
          signal: request.signal,
          redirect: "manual",
          dispatcher,
        });
        const location = res.headers.get("location");
        if (!isRedirect(res.status) || location === null || request.redirect === "manual") {
          // undici's Response is the platform's in all but name: same status, headers and body.
          return res as unknown as Response;
        }
        await res.body?.cancel();
        if (request.redirect === "error") throw new TypeError(`redirected to ${location}`);
        if (hops >= MAX_REDIRECTS) throw new TypeError(`more than ${MAX_REDIRECTS} redirects`);
        const next = new URL(location, url);
        if (next.protocol !== "https:" && next.protocol !== "http:") {
          throw new TypeError(`redirected to a ${next.protocol} URL`);
        }
        // As fetch: a 303, or a 301 or 302 answering a POST, is followed with a GET and no body.
        if (
          res.status === 303
            ? method !== "HEAD"
            : (res.status === 301 || res.status === 302) && method === "POST"
        ) {
          method = "GET";
          body = undefined;
          headers = headers.filter(([name]) => !name.toLowerCase().startsWith("content-"));
        }
        if (next.origin !== url.origin) {
          headers = headers.filter(([name]) => CROSS_ORIGIN_HEADERS.has(name.toLowerCase()));
        }
        url = next;
      }
    } catch (error) {
      const refused = privateAddressIn(error);
      if (!refused) throw error;
      throw new PermanentError(
        `a request to ${refused.host} was refused: it leads to an address Backcast may not reach`,
        { cause: refused },
      );
    }
  };
}
