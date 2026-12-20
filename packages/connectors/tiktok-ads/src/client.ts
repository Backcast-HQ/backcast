// Calls to TikTok's Business API (the Marketing API, v1.3). The token goes in an `Access-Token`
// header, never the URL; the app secret only ever goes to the one endpoint that asks for it.
//
// TikTok answers HTTP 200 for nearly everything and puts the outcome in the body's `code`: 0 is
// success. A client that only checked the status would read a throttled page as an empty one, and
// an empty window is one the load deletes stored rows against. So every non-zero code throws.

import {
  AccessDeniedError,
  type ConnectorError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_VERSION = "v1.3";
export const API_BASE = `https://business-api.tiktok.com/open_api/${API_VERSION}`;

export const credentialsSchema = z.object({
  /** A Marketing API access token. TikTok's don't expire; they last until the user revokes them. */
  accessToken: z.string().min(1),
  /** The TikTok app's id, which listing the advertisers a token reaches needs. */
  appId: z.string().min(1),
  /** The TikTok app's secret, sent only to the advertiser list, which asks for it. */
  appSecret: z.string().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/**
 * What a GET needs: a token, whoever granted it. The organic TikTok connector (ADR 0050) calls the
 * same Business API with a TikTok account holder's token, which has no app id or secret beside it.
 */
export interface TokenContext {
  credentials: { accessToken: string };
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

const envelope = z.object({
  code: z.number(),
  message: z.string().optional(),
  data: z.unknown().optional(),
});

/**
 * Sorts a TikTok code into an SDK error, by the families TikTok documents: 40100 is its rate limit;
 * 401xx are the token (missing, expired, revoked); 40001 is no permission on the advertiser; 40200
 * and 40201 a task still running; 5xxxx its own faults. Anything else (a bad field, a bad
 * parameter) fails the same way on every retry. Messages carry TikTok's code and message only.
 */
export function tiktokError(code: number, message: string): ConnectorError {
  const summary = `TikTok ${code}: ${message.slice(0, 300)}`;
  if (code === 40100) return new RateLimitedError(summary);
  if (code > 40100 && code < 40200) return new ReauthRequiredError(summary);
  if (code === 40001) return new AccessDeniedError(summary);
  if (code === 40200 || code === 40201 || code >= 50000) return new TransientError(summary);
  return new PermanentError(summary);
}

/** The URL for a path and parameters. Arrays go as JSON, as TikTok's GET endpoints take them. */
export function apiUrl(path: string, params: Record<string, string | readonly string[]>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    search.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const query = search.toString();
  return `${API_BASE}${path}${query ? `?${query}` : ""}`;
}

/** One GET, unwrapped from TikTok's envelope. Throws a sorted error for any non-zero code. */
export async function tiktokGet(
  ctx: TokenContext,
  path: string,
  params: Record<string, string | readonly string[]>,
): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(apiUrl(path, params), {
        // `Access-Token`, not `Authorization: Bearer`: TikTok ignores the latter.
        headers: { "Access-Token": ctx.credentials.accessToken },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`TikTok request failed: ${(error as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 429) throw new RateLimitedError(`TikTok ${res.status}`);
    if (res.status === 401) throw new ReauthRequiredError(`TikTok ${res.status}`);
    if (res.status >= 500) throw new TransientError(`TikTok ${res.status}`);
    throw new PermanentError(`TikTok ${res.status}: ${text.slice(0, 300)}`);
  }
  let body: z.infer<typeof envelope>;
  try {
    body = envelope.parse(JSON.parse(text));
  } catch {
    throw new TransientError(`TikTok returned ${res.status} with a body that isn't its envelope`);
  }
  if (body.code !== 0) throw tiktokError(body.code, body.message ?? "");
  return body.data;
}
