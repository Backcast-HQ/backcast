// Which network addresses a customer's CSV link may reach, checked where the connection is made.
// The web and the worker sit next to the database and, on a cloud host, the metadata service, so
// a link may only reach public addresses. The check runs inside the socket's own DNS lookup: the
// address checked is the address connected to, so a name that answers differently a moment later
// (DNS rebinding) never gets a second, unchecked lookup. TLS still verifies the certificate against
// the name in the link.
import { lookup as dnsLookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, type Dispatcher, fetch as undiciFetch } from "undici";

/** A name's addresses, as `dns.lookup` with `all: true` gives them. */
export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

const systemResolve: Resolve = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true, order: "verbatim" }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    );
  });

/**
 * Whether a self-hoster lets links reach private addresses: BACKCAST_CSV_ALLOW_PRIVATE=on, for
 * files on their own network. Off by default, and a hosted deployment leaves it off.
 */
export function privateAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.BACKCAST_CSV_ALLOW_PRIVATE === "on";
}

/** A connection refused because the name led to an address that isn't public. */
export class PrivateAddressError extends Error {
  override readonly name = "PrivateAddressError";
  readonly code = "ECSVPRIVATEADDRESS";
  constructor(
    readonly host: string,
    readonly address: string,
  ) {
    super(`${host} resolves to an address that isn't public`);
  }
}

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
    parsed = ipaddr.parse(address.replace(/^\[|\]$/g, ""));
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

/** Which addresses a connection may be made to: public ones, or any when a self-hoster allows. */
export type AddressPolicy = (address: string) => boolean;

const publicOnly: AddressPolicy = (address) => privateAllowed() || isPublicAddress(address);

/**
 * A socket lookup that resolves the name once, refuses it unless every address it answers passes
 * the policy, and hands the socket only the addresses it checked, so the socket connects to
 * nothing else.
 */
export function guardedLookup(
  resolve: Resolve = systemResolve,
  allow: AddressPolicy = publicOnly,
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

/** A connection pool whose every new connection goes through `guardedLookup`. */
export function guardedDispatcher(
  opts: { resolve?: Resolve; allow?: AddressPolicy } = {},
): Dispatcher {
  return new Agent({ connect: { lookup: guardedLookup(opts.resolve, opts.allow) } });
}

let shared: Dispatcher | undefined;

/** The process's guarded pool, made when first needed. */
export function csvDispatcher(): Dispatcher {
  shared ??= guardedDispatcher();
  return shared;
}

export type Http = (request: Request) => Promise<Response>;

/**
 * Sends a request through a guarded pool, with undici's own fetch. Not the platform's fetch: a
 * framework may wrap that one and rebuild the request without its dispatcher (Next.js's does),
 * which would quietly drop the guard.
 */
export function guardedFetch(
  dispatcher: Dispatcher = csvDispatcher(),
  allow: AddressPolicy = publicOnly,
): Http {
  return async (request) => {
    // A socket never looks up an address written in the URL, so the lookup can't check it: check
    // it here, with the same policy.
    const { hostname } = new URL(request.url);
    const literal = hostname.replace(/^\[|\]$/g, "");
    if (isIP(literal) && !allow(literal)) throw new PrivateAddressError(hostname, literal);
    const res = await undiciFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      signal: request.signal,
      // Never followed here: each hop is the caller's to check (guardedGet).
      redirect: "manual",
      dispatcher,
    });
    // undici's Response is the platform's in all but name: same status, headers and body stream.
    return res as unknown as Response;
  };
}

const REPLAY = Symbol.for("backcast.connector-csv.replay");

/**
 * Marks an http that answers from recordings or a stand-in, never the network, so the CSV
 * connector reads files through it as it is. For tests and the e2e stand-in only.
 */
export function replayHttp<T extends Http>(http: T): T {
  return Object.assign(http, { [REPLAY]: true });
}

/**
 * What a CSV read sends its requests through: a marked replay as it is, and anything else, the
 * platform's network fetch included, replaced by the guarded fetch. So a request that reaches the
 * network always goes through the guard, whatever http the platform passed.
 */
export function csvTransport(http: Http, dispatcher?: Dispatcher): Http {
  return REPLAY in http ? http : guardedFetch(dispatcher);
}

/** Whether an error, or anything in its chain of causes, is a refused private address. */
export function privateAddressIn(error: unknown): PrivateAddressError | null {
  for (let e = error, depth = 0; e && depth < 8; depth++) {
    if (e instanceof PrivateAddressError) return e;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}
