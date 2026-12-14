// Fetching a file from an address a user typed. The web and the worker sit next to the database
// and, on a cloud host, the metadata service, so a link may only reach public addresses. Two
// checks, on the first request and on every redirect: `refuseUrl` reads the link as written, and
// the connection's own DNS lookup (egress.ts) checks the address actually connected to.
import { isIP } from "node:net";
import { PermanentError } from "@backcast/connectors-sdk";
import { isPublicAddress, privateAddressIn, privateAllowed, type Http } from "./egress.ts";

const NOT_PUBLIC = "names an address that isn't public";

/**
 * Why a URL may not be fetched, or null if it may. With private addresses allowed (a self-hoster's
 * own network), only the scheme and a login in the URL are checked.
 */
export function refuseUrl(raw: string, allowPrivate: boolean = privateAllowed()): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "isn't a URL";
  }
  if (url.protocol !== "https:") return "must use https";
  if (url.username || url.password) return "mustn't carry a login; use the credentials";
  if (allowPrivate) return null;
  // The URL parser has already turned 0x7f000001, 2130706433 and 127.1 into 127.0.0.1.
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const literal = host.replace(/^\[|\]$/g, "");
  if (isIP(literal)) return isPublicAddress(literal) ? null : NOT_PUBLIC;
  if (!host.includes(".")) return "names a host on the local network";
  if (/\.(?:localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)) {
    return "names a host on the local network";
  }
  return null;
}

const MAX_REDIRECTS = 5;

/**
 * GETs a user's URL, following up to five redirects, each checked by `refuseUrl`. `http` is the
 * transport `csvTransport` picked: on the network, the guarded fetch, which connects each hop only
 * to public addresses its own lookup checked. The login header goes only to the host the user
 * named.
 */
export async function guardedGet(
  http: Http,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> {
  const origin = new URL(url).origin;
  let at = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const why = refuseUrl(at);
    if (why) throw new PermanentError(`the CSV URL ${why}`);
    const sent = { ...headers };
    if (new URL(at).origin !== origin) delete sent.Authorization;
    let res: Response;
    try {
      res = await http(new Request(at, { headers: sent, signal, redirect: "manual" }));
    } catch (error) {
      if (privateAddressIn(error)) throw new PermanentError(`the CSV URL ${NOT_PUBLIC}`);
      throw error;
    }
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return res;
    await res.body?.cancel();
    try {
      at = new URL(location, at).toString();
    } catch {
      throw new PermanentError("the CSV URL redirects to an address that isn't a URL");
    }
  }
  throw new PermanentError("the CSV URL redirects too many times");
}

/**
 * The body as text, refusing more than `max` bytes without buffering them. UTF-8, or Windows-1252
 * (what Excel on Windows saves as CSV) when the bytes aren't valid UTF-8.
 */
export async function readText(res: Response, max: number): Promise<string> {
  if (Number(res.headers.get("content-length") ?? 0) > max) throw tooLarge(max);
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw tooLarge(max);
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function tooLarge(max: number) {
  return new PermanentError(`the CSV is larger than ${Math.round(max / 1024 / 1024)} MB`);
}
