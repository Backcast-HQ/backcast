// Sending one built request through `ctx.http`, which connects only to addresses the egress guard
// allows (ADR 0040), and reading its answer within the limits: same-origin redirects for GET only,
// a 30 second timeout, a 10 MB body read while streaming, and a few retries of the failures worth
// retrying before the runner's own retries take over. Errors carry a status and an origin, never a
// query string, header or body.
import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { refuseUrl } from "@backcast/connector-csv";
import { privateAddressIn } from "@backcast/connectors-sdk/egress";
import type { Built } from "./request.ts";

type Http = (request: Request) => Promise<Response>;

export const TIMEOUT_MS = 30_000;
export const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const RETRIES = 3;
const MAX_WAIT_S = 60;

export interface Answer {
  status: number;
  contentType: string;
  /** The body's size in bytes. */
  size: number;
  text: string;
  /** The URL that answered, after any redirects. */
  url: string;
  headers: Headers;
}

export interface TransportOptions {
  http: Http;
  signal: AbortSignal;
  /** Waits between retries; tests pass one that doesn't. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** For jitter; tests pass a fixed one. */
  random?: () => number;
}

export function sleepFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const where = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "the API";
  }
};

/** The body as text, refusing more than `max` bytes without buffering them. */
async function readBody(res: Response, max: number): Promise<{ text: string; size: number }> {
  if (Number(res.headers.get("content-length") ?? 0) > max) throw tooLarge();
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
        throw tooLarge();
      }
      chunks.push(value);
    }
  }
  return { text: Buffer.concat(chunks).toString("utf8"), size };
}

function tooLarge() {
  return new PermanentError(`the response is larger than ${MAX_BODY_BYTES / 1024 / 1024} MB`);
}

/** Seconds a Retry-After asks for: a number, or an HTTP date. Undefined when there's none. */
function retryAfter(res: Response): number | undefined {
  const raw = res.headers.get("retry-after")?.trim() ?? "";
  if (raw === "") return undefined;
  let digits = true;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c < 48 || c > 57) digits = false;
  }
  if (digits && raw.length <= 6) return Number(raw);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

class Retry {
  constructor(
    readonly error: TransientError | RateLimitedError,
    readonly afterS: number | undefined,
  ) {}
}

/** One attempt: the request and its redirects. A failure worth retrying is a `Retry`. */
async function attempt(
  built: Built,
  opts: TransportOptions,
  maxBytes: number,
): Promise<Answer | Retry> {
  const origin = where(built.url);
  let at = built.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const why = refuseUrl(at);
    if (why) throw new PermanentError(`the URL ${why}`);
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = AbortSignal.any([opts.signal, timeout]);
    let res: Response;
    try {
      res = await opts.http(
        new Request(at, {
          method: built.method,
          headers: built.headers,
          ...(built.body !== null ? { body: built.body } : {}),
          redirect: "manual",
          signal,
        }),
      );
    } catch (error) {
      if (opts.signal.aborted) throw error;
      if (privateAddressIn(error)) {
        throw new PermanentError(
          `a request to ${where(at)} was refused: it leads to an address Backcast may not reach`,
        );
      }
      if (error instanceof PermanentError) throw error;
      if (timeout.aborted) {
        return new Retry(
          new TransientError(`${where(at)} didn't answer in ${TIMEOUT_MS / 1000} seconds`),
          undefined,
        );
      }
      return new Retry(new TransientError(`the connection to ${where(at)} failed`), undefined);
    }
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      if (built.method !== "GET") {
        throw new PermanentError(
          `${origin} redirected a ${built.method} request, which Backcast doesn't follow`,
        );
      }
      let next: URL;
      try {
        next = new URL(location, at);
      } catch {
        throw new PermanentError(`${origin} redirects to an address that isn't a URL`);
      }
      if (next.origin !== origin) {
        throw new PermanentError(
          `${origin} redirects to ${next.origin}, another origin, which Backcast doesn't follow`,
        );
      }
      at = next.href;
      continue;
    }
    const status = res.status;
    const what = `${origin} answered ${status}`;
    if (status === 429) {
      await res.body?.cancel();
      const after = retryAfter(res);
      return new Retry(new RateLimitedError(what, after), after);
    }
    if (status === 408 || status >= 500) {
      await res.body?.cancel();
      return new Retry(new TransientError(what), retryAfter(res));
    }
    let read: { text: string; size: number };
    try {
      read = await readBody(res, maxBytes);
    } catch (error) {
      // Too large is the response's; a body cut off, or the timeout firing mid-read, is a
      // dropped connection like any other.
      if (error instanceof PermanentError || opts.signal.aborted) throw error;
      return new Retry(
        new TransientError(
          timeout.aborted
            ? `${where(at)} didn't finish answering in ${TIMEOUT_MS / 1000} seconds`
            : `the connection to ${where(at)} dropped mid-answer`,
        ),
        undefined,
      );
    }
    return {
      status,
      contentType: res.headers.get("content-type") ?? "",
      size: read.size,
      text: read.text,
      url: at,
      headers: res.headers,
    };
  }
  throw new PermanentError(`${origin} redirects too many times`);
}

/**
 * Sends a request, retrying a 429, 408, 5xx, timeout or dropped connection up to three times, with
 * exponential backoff and jitter, or the Retry-After the API sends, up to 60 seconds. Answers any
 * other status as is: the caller decides what a status means.
 */
export async function send(
  built: Built,
  opts: TransportOptions,
  maxBytes = MAX_BODY_BYTES,
): Promise<Answer> {
  const sleep = opts.sleep ?? sleepFor;
  const random = opts.random ?? Math.random;
  for (let n = 0; ; n++) {
    const out = await attempt(built, opts, maxBytes);
    if (!(out instanceof Retry)) return out;
    if (n >= RETRIES) throw out.error;
    const backoff = Math.min(MAX_WAIT_S, 2 ** n) * (0.5 + random() / 2);
    const wait = Math.min(MAX_WAIT_S, out.afterS ?? backoff);
    await sleep(wait * 1000, opts.signal);
  }
}

/**
 * What a status that isn't success means for the sync, as the existing errors and their fixed
 * codes: a refused secret is the login's to fix; without one, a 401 or a 403 is this request's.
 */
export function statusError(answer: Answer, sentSecret: boolean): Error | null {
  const { status } = answer;
  if (status >= 200 && status < 300) return null;
  const what = `${where(answer.url)} answered ${status}`;
  if (status === 401)
    return sentSecret ? new ReauthRequiredError(what) : new AccessDeniedError(what);
  if (status === 403) return new AccessDeniedError(what);
  return new PermanentError(what);
}
