// Where the assistant's provider calls may go (ADR 0024). The base URL is typed by an owner or
// admin, and the server fetches it, so it's guarded like a connector's request: on the URL as
// written, and inside the connection's own DNS lookup on the address actually connected to (the
// connector SDK's guarded lookup, ADR 0040), on the first request and on every redirect.
//
// Public addresses are allowed. Private, loopback, link-local and other internal addresses are
// refused unless the operator lists them in BACKCAST_AI_EGRESS_ALLOW: comma-separated `host:port`
// entries (`localhost:11434`, `ollama:11434`, `host.docker.internal:1234`) and addresses or CIDR
// ranges, each with an optional port (`10.0.5.0/24:11434`, `[::1]:11434`, `192.168.1.20`). An
// entry without a port allows every port. Addresses and ranges are read as BACKCAST_EGRESS_ALLOW
// reads them. Cloud metadata addresses are refused always, even listed. The quick start lists
// Ollama's and LM Studio's default local addresses; Compose lists nothing.
//
// A refused address is never connected to, and every refusal of a private address says the same
// thing, so the connection test can't tell an open port from a closed one.
import { isIP } from "node:net";
import {
  guardedLookup,
  isMetadataAddress,
  isPublicAddress,
  parseAddressRange,
  PrivateAddressError,
  privateAddressIn,
  type AddressRange,
  type Resolve,
} from "@backcast/connectors-sdk/egress";
import { Agent, buildConnector, fetch as undiciFetch, type Dispatcher } from "undici";

export { isMetadataAddress };

/** A provider call refused because of where it would go. The message is safe to show. */
export class RefusedUrlError extends Error {
  override readonly name = "RefusedUrlError";
}

/** What a base URL that leads to a private address nobody listed is told. */
export const PRIVATE_REFUSAL =
  "The base URL is on a private network this server isn't allowed to reach. To use it, the server's operator adds its host and port to BACKCAST_AI_EGRESS_ALLOW.";

/** What a base URL that names a cloud metadata address is told. */
export const METADATA_REFUSAL =
  "The base URL names a cloud metadata address, which Backcast never reaches.";

/** Where provider calls may connect. */
export interface AiEgressPolicy {
  /** Whether a connection for a request to `host` on `port` may be made to `address`. */
  allows: (host: string, port: number, address: string) => boolean;
  /**
   * Whether the operator listed anything. When they did, a name that only means something on a
   * local network is left to the address check rather than refused by its look.
   */
  opened: boolean;
}

interface Entry {
  /** A name the URL must use, lowercased; or else a range the address must be in. */
  host?: string;
  range?: AddressRange;
  /** Any port when undefined. */
  port?: number;
}

const LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const HOSTNAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})*$`);

/** A URL's host as compared: lowercased, without brackets or a trailing dot. */
function normalHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
}

/** One BACKCAST_AI_EGRESS_ALLOW entry, or null if it isn't one. */
function parseEntry(entry: string): Entry | null {
  let target = entry;
  let portText: string | undefined;
  const bracketed = /^\[([^\]]+)\](?::(.*))?$/.exec(entry);
  if (bracketed) {
    target = bracketed[1] ?? "";
    portText = bracketed[2];
  } else if (entry.split(":").length === 2) {
    // One colon: a port after a name, an IPv4 address or an IPv4 range. More is a bare IPv6 one.
    [target = "", portText] = entry.split(":");
  }
  let port: number | undefined;
  if (portText !== undefined) {
    if (!/^\d{1,5}$/.test(portText)) return null;
    port = Number(portText);
    if (port < 1 || port > 65535) return null;
  }
  const withPort = port === undefined ? {} : { port };
  const range = parseAddressRange(target);
  if (range) return { range, ...withPort };
  if (bracketed) return null;
  const host = normalHost(target);
  // A dotted number that isn't a four-part address ("10.1") would never match a URL's host.
  if (!HOSTNAME.test(host) || /^[\d.]+$/.test(host)) return null;
  return { host, ...withPort };
}

/**
 * The provider calls' policy, from BACKCAST_AI_EGRESS_ALLOW. Throws, naming the entry, if an entry
 * is neither a `host:port` (or a name alone) nor an address or range with an optional port.
 */
export function aiEgressPolicy(
  env: Record<string, string | undefined> = process.env,
): AiEgressPolicy {
  const entries: Entry[] = [];
  for (const raw of (env.BACKCAST_AI_EGRESS_ALLOW ?? "").split(",")) {
    const text = raw.trim();
    if (!text) continue;
    const entry = parseEntry(text);
    if (!entry) {
      throw new Error(
        `BACKCAST_AI_EGRESS_ALLOW has an entry that isn't a host:port, an IP address or a CIDR range: "${text}"`,
      );
    }
    entries.push(entry);
  }
  return {
    allows: (host, port, address) => {
      if (isMetadataAddress(address)) return false;
      if (isPublicAddress(address)) return true;
      const name = normalHost(host);
      return entries.some(
        (e) =>
          (e.port === undefined || e.port === port) &&
          (e.host !== undefined ? e.host === name : (e.range?.(address) ?? false)),
      );
    },
    opened: entries.length > 0,
  };
}

let cached: { raw: string; policy: AiEgressPolicy } | undefined;

/** The environment's policy, read again only when the setting changes. */
function envPolicy(): AiEgressPolicy {
  const raw = process.env.BACKCAST_AI_EGRESS_ALLOW ?? "";
  if (cached?.raw !== raw) {
    cached = { raw, policy: aiEgressPolicy({ BACKCAST_AI_EGRESS_ALLOW: raw }) };
  }
  return cached.policy;
}

/** A port as undici or a URL gives it (blank for the scheme's default), as a number. */
function portFor(port: string | number | undefined, protocol: string): number {
  if (port !== undefined && port !== "") return Number(port);
  return protocol === "https:" ? 443 : 80;
}

/**
 * Why a base URL (or a redirect's target) may not be used, as a sentence to show, or null if it
 * may: http or https, no login in the URL, and an address the policy allows. With nothing listed,
 * names that only mean something on a local network are refused too.
 */
export function refuseBaseUrl(raw: string, policy: AiEgressPolicy = envPolicy()): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "The base URL isn't a URL.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "The base URL must start with http or https.";
  }
  if (url.username || url.password) return "The base URL mustn't carry a login; use the API key.";
  const host = normalHost(url.hostname);
  if (isIP(host)) {
    if (isMetadataAddress(host)) return METADATA_REFUSAL;
    return policy.allows(host, portFor(url.port, url.protocol), host) ? null : PRIVATE_REFUSAL;
  }
  if (policy.opened) return null;
  if (
    !host.includes(".") ||
    /\.(?:localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)
  ) {
    return PRIVATE_REFUSAL;
  }
  return null;
}

/**
 * A connection pool whose every new connection is checked against the policy with the request's
 * host and port: an IP written in the URL as is, a name through the SDK's guarded lookup, which
 * resolves it once and connects only to the addresses it checked. It never uses a proxy, and keeps
 * to HTTP/1.1, as the SDK's guard does.
 * `resolve` is for tests.
 */
export function aiDispatcher(policy: AiEgressPolicy, opts: { resolve?: Resolve } = {}): Dispatcher {
  return new Agent({
    allowH2: false,
    connect: (options, callback) => {
      const host = normalHost(options.hostname);
      const port = portFor(options.port, options.protocol);
      const allow = (address: string) => policy.allows(host, port, address);
      if (isIP(host) && !allow(host)) {
        callback(new PrivateAddressError(options.hostname, host), null);
        return;
      }
      buildConnector({ lookup: guardedLookup(opts.resolve, allow), allowH2: false })(
        options,
        callback,
      );
    },
  });
}

const MAX_REDIRECTS = 5;
/** Headers that carry a provider key: dropped on a redirect to another origin. */
const KEY_HEADERS = ["authorization", "x-api-key", "x-goog-api-key", "api-key"];

export type FetchFunction = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

let pools = new WeakMap<AiEgressPolicy, Dispatcher>();

/** Forgets the shared connection pools and policy, for tests that change the environment. */
export function resetPools(): void {
  pools = new WeakMap();
  cached = undefined;
}

/**
 * A fetch for the AI SDK's providers that only reaches addresses the policy allows: by default,
 * the environment's. Every hop of a redirect is checked as the first request is, at most five are
 * followed, and a hop to another origin goes without the key's headers. `dispatcher` is for tests.
 */
export function aiFetch(
  options: { policy?: AiEgressPolicy; dispatcher?: Dispatcher } = {},
): FetchFunction {
  const policy = options.policy ?? envPolicy();
  let dispatcher = options.dispatcher ?? pools.get(policy);
  if (!dispatcher) {
    dispatcher = aiDispatcher(policy);
    pools.set(policy, dispatcher);
  }
  const pool = dispatcher;
  return async (input, init) => {
    const first = new Request(input, init);
    let method = first.method;
    let body: string | ArrayBuffer | undefined =
      method === "GET" || method === "HEAD" ? undefined : await first.arrayBuffer();
    const headers = new Headers(first.headers);
    const origin = new URL(first.url).origin;
    let at = first.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const why = refuseBaseUrl(at, policy);
      if (why) throw new RefusedUrlError(why);
      if (new URL(at).origin !== origin) for (const h of KEY_HEADERS) headers.delete(h);
      let res: Response;
      try {
        res = (await undiciFetch(at, {
          method,
          headers: [...headers],
          ...(body === undefined ? {} : { body }),
          signal: first.signal,
          redirect: "manual",
          dispatcher: pool,
        })) as unknown as Response;
      } catch (error) {
        // The same sentence as a refusal of the URL as written: a refused address is never
        // connected to, so nothing said here depends on whether anything listens there.
        if (privateAddressIn(error)) throw new RefusedUrlError(PRIVATE_REFUSAL);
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
