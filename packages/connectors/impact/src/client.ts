// Calls to Impact.com's Brand API (ADR 0056): https://integrations.impact.com/impact-brand/reference.
// A login is the account's SID and an auth token, sent as HTTP Basic (`SID:token`). Neither the
// token nor a URL is ever logged, and no error carries Impact's text beyond a short reason.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.impact.com";
/** Pages a list may run to before the read stops trusting it. */
const MAX_PAGES = 1_000;

/** An account SID as Impact shows it: letters and digits, such as `IRaBc123...`. */
export const accountSidSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{6,64}$/, "an Impact account SID, letters and digits");

export const credentialsSchema = z.object({
  /** The account SID, from Settings, then Technical, then API in Impact. */
  accountSid: accountSidSchema,
  /** The auth token beside it, kept like a password. */
  authToken: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

const errorBody = z
  .object({
    Message: z.string().optional(),
    message: z.string().optional(),
  })
  .loose();

/** A short reason from Impact's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) detail = parsed.data.Message ?? parsed.data.message ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  return `Impact ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function impactError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A SID and token Impact doesn't accept: only new ones mend it.
  if (status === 401) {
    return new ReauthRequiredError(
      `${summary}. Copy the account SID and auth token again from Impact's API settings`,
    );
  }
  if (status === 403) {
    return new AccessDeniedError(
      `${summary}. The token can't read actions: give it read access to actions and programs in Impact`,
    );
  }
  // 1,000 requests an hour (ADR 0056): the next run tries again.
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : 3600);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

/** The Basic authorization header for a login. */
export function authorization(credentials: Credentials): string {
  const pair = `${credentials.accountSid.trim()}:${credentials.authToken.trim()}`;
  return `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
}

/** One GET as parsed JSON. `url` is a full URL on Impact's API, never another host. */
export async function impactGet(ctx: CallContext, url: URL, what: string): Promise<unknown> {
  if (url.origin !== API_BASE) {
    throw new PermanentError(`Impact pointed ${what} at another host`);
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        headers: { Authorization: authorization(ctx.credentials), Accept: "application/json" },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`Impact ${what} failed: ${(error as Error).name}`);
  }
  const text = await res.text();
  if (!res.ok) throw impactError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`Impact ${what} returned ${res.status} with a body that isn't JSON`);
  }
}

/** A path under the account, with its query. */
export function accountUrl(
  credentials: Credentials,
  path: string,
  params: Readonly<Record<string, string>> = {},
): URL {
  const url = new URL(
    `${API_BASE}/Advertisers/${encodeURIComponent(credentials.accountSid.trim())}${path}`,
  );
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
}

const page = z
  .object({
    "@nextpageuri": z.string().nullable().optional(),
  })
  .loose();

/**
 * Every object of a paged list (`key`, such as `Actions`), following `@nextpageuri`, a path on
 * Impact's API, until it's empty. Anything but a list fails: read as no rows, a load could replace
 * real ones with nothing.
 */
export async function* listAll(
  ctx: CallContext,
  first: URL,
  key: string,
  what: string,
): AsyncGenerator<unknown> {
  let url = first;
  const seen = new Set<string>([url.toString()]);
  for (let n = 1; n <= MAX_PAGES; n++) {
    const body = await impactGet(ctx, url, what);
    const parsed = page.safeParse(body);
    const items = (body as Record<string, unknown> | null)?.[key];
    if (!parsed.success || !Array.isArray(items)) {
      throw new PermanentError(`Impact answered ${what} in an unknown shape`);
    }
    yield* items;
    const next = parsed.data["@nextpageuri"]?.trim();
    if (!next) return;
    let nextUrl: URL;
    try {
      nextUrl = new URL(next, API_BASE);
    } catch {
      throw new PermanentError(`Impact gave a next page for ${what} that isn't a URL`);
    }
    if (seen.has(nextUrl.toString())) {
      throw new PermanentError(`Impact repeated a page listing ${what}`);
    }
    seen.add(nextUrl.toString());
    url = nextUrl;
  }
  throw new PermanentError(`Impact listed more than ${MAX_PAGES} pages of ${what}`);
}

/** Impact's ids, documented as integers, sometimes sent as strings. */
const id = z.union([z.string().regex(/^[0-9]{1,20}$/), z.int().nonnegative().transform(String)]);

const programBody = z
  .object({
    Id: id,
    Name: z.string().nullable().optional(),
    State: z.string().nullable().optional(),
  })
  .loose();

export interface Program {
  id: string;
  name: string;
  state: string;
}

/** Every program (Impact's API calls them campaigns) of the account, in any state. */
export async function listPrograms(ctx: CallContext): Promise<Program[]> {
  const programs: Program[] = [];
  for await (const raw of listAll(
    ctx,
    accountUrl(ctx.credentials, "/Campaigns"),
    "Campaigns",
    "programs",
  )) {
    const parsed = programBody.safeParse(raw);
    if (!parsed.success) throw new PermanentError("Impact answered a program in an unknown shape");
    programs.push({
      id: parsed.data.Id,
      name: parsed.data.Name?.trim() || `Impact program ${parsed.data.Id}`,
      state: parsed.data.State?.trim() || "ACTIVE",
    });
  }
  return programs;
}
