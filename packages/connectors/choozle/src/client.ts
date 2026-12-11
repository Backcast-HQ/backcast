// Calls to Choozle's Outbound Reporting API (https://app.choozle.com/apidoc/). A login is an API
// profile's email and its secret key. The key never leaves this process: each run signs the email
// and the current time with it (HMAC-SHA256, lowercase hex) and trades the signature for a token
// that lasts two hours, sent in a header literally named `token`.

import { createHmac } from "node:crypto";
import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://app.choozle.com/api";

export const credentialsSchema = z.object({
  /** The email of the Choozle API profile the key was issued to. */
  email: z.string().trim().min(3).includes("@"),
  /** The API profile's secret key. */
  apiKey: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** Choozle's signature: lowercase hex HMAC-SHA256 of the email and the timestamp, keyed by the secret. */
export function signature(apiKey: string, email: string, timestamp: string): string {
  return createHmac("sha256", apiKey)
    .update(email + timestamp)
    .digest("hex");
}

/** ISO 8601 with an explicit offset and no milliseconds, as the spec writes it: `2026-12-07T19:31:02+00:00`. */
export function timestamp(now: Date): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

/** Choozle's error body: `{ "error": "..." }`. It never holds the key or a token. */
function reason(status: number, text: string): string {
  let message = "";
  try {
    const parsed = z.object({ error: z.string() }).safeParse(JSON.parse(text));
    if (parsed.success) message = parsed.data.error;
  } catch {
    // Not JSON: the status says enough.
  }
  return `Choozle ${status}${message ? `: ${message.slice(0, 300)}` : ""}`;
}

/** Sorts a failed data call into an SDK error. */
export function choozleError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  // A token minted moments ago that's refused: the next attempt signs in again.
  if (status === 401) return new TransientError(summary);
  if (status === 403) return new AccessDeniedError(summary);
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

async function send(ctx: CallContext, request: Request, what: string): Promise<Response> {
  try {
    return await ctx.http(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Choozle ${what} failed: ${(error as Error).message}`);
  }
}

/** Signs in: the email and key for a two-hour token. */
export async function signIn(
  ctx: CallContext,
  now: () => Date = () => new Date(),
): Promise<string> {
  const email = ctx.credentials.email.trim();
  const at = timestamp(now());
  const res = await send(
    ctx,
    new Request(`${API_BASE}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        email,
        timestamp: at,
        signature: signature(ctx.credentials.apiKey.trim(), email, at),
      }).toString(),
      signal: ctx.signal,
    }),
    "sign-in",
  );
  const text = await res.text();
  if (!res.ok) {
    // 401 "Request incomplete" is Choozle's answer to a wrong email, a wrong key and a clock more
    // than five minutes out alike. Only a new key (or a fixed clock) mends it. A 403 here refuses
    // the profile as a whole (disabled, or blocked), not one account.
    if (res.status === 401 || res.status === 403) {
      throw new ReauthRequiredError(
        `${reason(res.status, text)}. Check the email is the API profile's and the key is its secret key`,
      );
    }
    // Anything else (a 429, an outage, an API that changed) isn't the key's fault.
    throw choozleError(res.status, text, res.headers.get("retry-after"));
  }
  let token: string;
  try {
    token = z.object({ token: z.string().min(1) }).parse(JSON.parse(text)).token;
  } catch {
    throw new TransientError(`Choozle sign-in returned ${res.status} without a token`);
  }
  return token;
}

/** One GET of an API path with a token. */
export async function choozleGet(
  ctx: CallContext,
  token: string,
  path: string,
  query: Record<string, string> = {},
): Promise<unknown> {
  const params = new URLSearchParams(query).toString();
  const res = await send(
    ctx,
    new Request(`${API_BASE}${path}${params ? `?${params}` : ""}`, {
      headers: { token },
      signal: ctx.signal,
    }),
    path,
  );
  const text = await res.text();
  if (!res.ok) throw choozleError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Choozle returned ${res.status} with a body that isn't JSON`);
  }
}
