// Fetching a file from an address a user typed. The worker sits next to the database and, on a
// cloud host, the metadata service, so an address that names an internal host is refused, on the
// first request and on every redirect. This checks the address as written; a public name that
// resolves to a private address needs a guard on the worker's egress, which a connector can't see.
import { PermanentError } from "@backcast/connectors-sdk";

/** Why a URL may not be fetched, or null if it may. */
export function refuseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "isn't a URL";
  }
  if (url.protocol !== "https:") return "must use https";
  if (url.username || url.password) return "mustn't carry a login; use the credentials";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) return refuseIpv6(host.slice(1, -1));
  if (/^[\d.]+$/.test(host) || /^0x/i.test(host)) return refuseIpv4(host);
  if (!host.includes(".")) return "names a host on the local network";
  if (/\.(?:localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)) {
    return "names a host on the local network";
  }
  return null;
}

function refuseIpv4(host: string): string | null {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return "names an address that isn't public";
  }
  const [a = 0, b = 0] = parts;
  const internal =
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b < 128) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224;
  return internal ? "names an address that isn't public" : null;
}

function refuseIpv6(host: string): string | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host)?.[1];
  if (mapped) return refuseIpv4(mapped);
  // Loopback, unspecified, unique local, link-local, multicast, and IPv4 written in hex.
  return /^(?:::1?|f[cd]|fe[89ab]|ff|::ffff:)/i.test(host) || host === "::"
    ? "names an address that isn't public"
    : null;
}

const MAX_REDIRECTS = 5;

/**
 * GETs a user's URL, following redirects only to addresses that pass `refuseUrl`. The login
 * header goes only to the host the user named.
 */
export async function guardedGet(
  http: (req: Request) => Promise<Response>,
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
    const res = await http(new Request(at, { headers: sent, signal, redirect: "manual" }));
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return res;
    await res.body?.cancel();
    at = new URL(location, at).toString();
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
