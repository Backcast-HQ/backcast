// Klaviyo's JSON:API: authorized requests, paging, and errors mapped to the SDK's.
import {
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API = "https://a.klaviyo.com/api";

/** The API revision every request names. Klaviyo supports a revision for two years. */
export const REVISION = "2025-10-15";

/** A private API key. It reaches exactly one Klaviyo account. */
export const klaviyoCredentials = z.object({ apiKey: z.string().regex(/^pk_\S+$/) });
export type KlaviyoCredentials = z.infer<typeof klaviyoCredentials>;

type Ctx = Pick<ConnectorContext<unknown, KlaviyoCredentials>, "credentials" | "http" | "signal">;

/**
 * Longer than this and a 429 is a daily allowance running out, not a burst limit: the reporting
 * endpoints allow 225 requests a day per account. The runner waits at most five minutes.
 */
const LONGEST_WAIT_SECONDS = 300;

const errorBody = z.object({
  errors: z.array(z.object({ code: z.string().optional(), detail: z.string().optional() })),
});

/** Sends a request with the key and revision, and returns the parsed JSON or throws. */
export async function klaviyoJson(
  ctx: Ctx,
  url: string,
  what: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Klaviyo-API-Key ${ctx.credentials.apiKey}`,
    revision: REVISION,
    Accept: "application/vnd.api+json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/vnd.api+json";
  const init: RequestInit = { headers, signal: ctx.signal };
  if (body !== undefined) {
    init.method = "POST";
    init.body = JSON.stringify(body);
  }
  const res = await ctx.http(new Request(url, init));
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  throw classifyKlaviyoError(res.status, text, what, res.headers.get("retry-after"));
}

/** Every resource of a JSON:API collection, following `links.next`. */
export async function klaviyoPages(ctx: Ctx, url: string, what: string) {
  const page = z.object({
    data: z.array(z.object({ id: z.string(), attributes: z.record(z.string(), z.unknown()) })),
    links: z.object({ next: z.string().nullable().optional() }).optional(),
  });
  const all: z.infer<typeof page>["data"] = [];
  for (let next: string | null | undefined = url; next;) {
    const body = page.parse(await klaviyoJson(ctx, next, what));
    all.push(...body.data);
    next = body.links?.next;
  }
  return all;
}

/**
 * Maps a Klaviyo error to an SDK error. An API key reaches one account, so a 401 (bad or revoked
 * key) or a 403 (the key lacks a scope) can only be fixed by a person making a new key.
 */
export function classifyKlaviyoError(
  status: number,
  body: string,
  what: string,
  retryAfter: string | null = null,
  now: Date = new Date(),
): Error {
  const detail = errorBody.safeParse(safeJson(body)).data?.errors[0]?.detail ?? "";
  const summary = `${what} returned ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
  if (status === 401 || status === 403) return new ReauthRequiredError(summary);
  if (status === 429) {
    const seconds = /^\d+$/.test(retryAfter?.trim() ?? "") ? Number(retryAfter) : undefined;
    if (seconds !== undefined && seconds > LONGEST_WAIT_SECONDS) {
      const resetsAt = new Date(now.getTime() + seconds * 1000).toISOString();
      return new QuotaExhaustedError(summary, resetsAt, "account");
    }
    return new RateLimitedError(summary, seconds);
  }
  if (status === 408 || status >= 500) return new TransientError(summary);
  return new PermanentError(summary);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
