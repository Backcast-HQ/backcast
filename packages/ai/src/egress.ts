// Where the assistant's provider calls may go (ADR 0024). The base URL is typed by an owner or
// admin, and the server fetches it, so it's guarded like a CSV link: on the URL as written, and
// inside the connection's own DNS lookup on the address actually connected to (the CSV source's
// guarded dispatcher), on the first request and on every redirect.
//
// Unlike a CSV link, private and loopback addresses are allowed by default, because local models
// (Ollama, LM Studio) are a core promise. BACKCAST_AI_PRIVATE_URLS=off refuses them, which a hosted
// deployment must set. Cloud metadata addresses are refused always.
import { isIP } from "node:net";
import {
  guardedDispatcher,
  isPublicAddress,
  privateAddressIn,
  type AddressPolicy,
} from "@backcast/connector-csv";
import ipaddr from "ipaddr.js";
import { fetch as undiciFetch, type Dispatcher } from "undici";

/** Whether base URLs may reach private and loopback addresses: yes unless set to `off`. */
export function privateUrlsAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.BACKCAST_AI_PRIVATE_URLS !== "off";
}

/** A provider call refused because of where it would go. The message is safe to show. */
export class RefusedUrlError extends Error {
  override readonly name = "RefusedUrlError";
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
    parsed = ipaddr.parse(address.replace(/^\[|\]$/g, ""));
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

/** Which addresses a provider call may connect to. */
export function addressPolicy(allowPrivate: boolean): AddressPolicy {
  return (address) => !isMetadataAddress(address) && (allowPrivate || isPublicAddress(address));
}

/**
 * Why a base URL (or a redirect's target) may not be used, or null if it may: http or https, no
 * login in the URL, and an address the policy allows. Without private addresses, names that only
 * mean something on a local network are refused too.
 */
export function refuseBaseUrl(
  raw: string,
  allowPrivate: boolean = privateUrlsAllowed(),
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "isn't a URL";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must start with http or https";
  if (url.username || url.password) return "mustn't carry a login; use the API key";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const literal = host.replace(/^\[|\]$/g, "");
  if (isIP(literal)) {
    if (isMetadataAddress(literal)) return "names a cloud metadata address";
    return allowPrivate || isPublicAddress(literal) ? null : "names an address that isn't public";
  }
  if (allowPrivate) return null;
  if (
    !host.includes(".") ||
    /\.(?:localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)
  ) {
    return "names a host on the local network";
  }
  return null;
}

const MAX_REDIRECTS = 5;
/** Headers that carry a provider key: dropped on a redirect to another origin. */
const KEY_HEADERS = ["authorization", "x-api-key", "x-goog-api-key", "api-key"];

export type FetchFunction = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

let pools: Partial<Record<"private" | "public", Dispatcher>> = {};

/** Forgets the shared connection pools, for tests that change the environment. */
export function resetPools(): void {
  pools = {};
}

/**
 * A fetch for the AI SDK's providers that only reaches addresses the policy allows. Every hop of a
 * redirect is checked as the first request is, at most five are followed, and a hop to another
 * origin goes without the key's headers. `dispatcher` is for tests.
 */
export function aiFetch(
  options: { allowPrivate?: boolean; dispatcher?: Dispatcher } = {},
): FetchFunction {
  const allowPrivate = options.allowPrivate ?? privateUrlsAllowed();
  const policy = addressPolicy(allowPrivate);
  const dispatcher =
    options.dispatcher ??
    (pools[allowPrivate ? "private" : "public"] ??= guardedDispatcher({ allow: policy }));
  return async (input, init) => {
    const first = new Request(input, init);
    let method = first.method;
    let body: string | ArrayBuffer | undefined =
      method === "GET" || method === "HEAD" ? undefined : await first.arrayBuffer();
    const headers = new Headers(first.headers);
    const origin = new URL(first.url).origin;
    let at = first.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const why = refuseBaseUrl(at, allowPrivate);
      if (why) throw new RefusedUrlError(`The base URL ${why}.`);
      const literal = new URL(at).hostname.replace(/^\[|\]$/g, "");
      if (isIP(literal) && !policy(literal)) {
        throw new RefusedUrlError("The base URL names an address that isn't allowed.");
      }
      if (new URL(at).origin !== origin) for (const h of KEY_HEADERS) headers.delete(h);
      let res: Response;
      try {
        res = (await undiciFetch(at, {
          method,
          headers: [...headers],
          ...(body === undefined ? {} : { body }),
          signal: first.signal,
          redirect: "manual",
          dispatcher,
        })) as unknown as Response;
      } catch (error) {
        if (privateAddressIn(error)) {
          throw new RefusedUrlError("The base URL leads to an address that isn't allowed.");
        }
        throw error;
      }
      const location = res.headers.get("location");
      if (res.status < 300 || res.status >= 400 || !location) return res;
      await res.body?.cancel();
      try {
        at = new URL(location, at).toString();
      } catch {
        throw new RefusedUrlError("The base URL redirects to an address that isn't a URL.");
      }
      // 307 and 308 repeat the request; the others turn it into a GET, as browsers do.
      if (res.status !== 307 && res.status !== 308) {
        method = "GET";
        body = undefined;
        headers.delete("content-type");
      }
    }
    throw new RefusedUrlError("The base URL redirects too many times.");
  };
}
