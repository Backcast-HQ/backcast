// Calls to CallRail's API v3: https://apidocs.callrail.com/. A login is a CallRail user's API key,
// sent as `Authorization: Token token="<key>"`; it reaches what that user can see. Neither the key
// nor a URL is ever logged, and no error carries CallRail's text beyond a short reason.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.callrail.com";
/** The most a list returns in one page (relative pagination on calls, offset on the rest). */
export const PAGE_SIZE = 250;
/** Pages a list may run to before the read stops trusting it. */
const MAX_PAGES = 2_000;

export const credentialsSchema = z.object({
  /** A CallRail user's API key, from Settings, then API Keys, in CallRail. */
  apiKey: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

const errorBody = z
  .object({
    error: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    errors: z
      .union([z.string(), z.array(z.unknown()), z.record(z.string(), z.unknown())])
      .optional(),
  })
  .loose();

/** A short reason from CallRail's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { error, errors } = parsed.data;
      detail = typeof error === "string" ? error : typeof errors === "string" ? errors : "";
    }
  } catch {
    // Not JSON: the status says enough.
  }
  return `CallRail ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function callrailError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A key CallRail doesn't accept: only a new key mends it.
  if (status === 401) {
    return new ReauthRequiredError(`${summary}. Make a new API key in CallRail and paste it`);
  }
  // API access turned off for the user, or limited to admins (ADR 0049).
  if (status === 403) {
    return new AccessDeniedError(
      `${summary}. The key's user can't use CallRail's API: an admin can ask CallRail to allow it`,
    );
  }
  // The hourly or daily allowance, shared by every integration on the account, is spent: the next
  // run tries again.
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : 3600);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

/** One GET as parsed JSON. `url` is a full URL on CallRail's API, never another host. */
export async function callrailGet(ctx: CallContext, url: URL, what: string): Promise<unknown> {
  if (url.origin !== API_BASE) {
    throw new PermanentError(`CallRail pointed ${what} at another host`);
  }
  let res: Response;
  try {
    res = await ctx.http(
      new Request(url, {
        headers: {
          Authorization: `Token token="${ctx.credentials.apiKey.trim()}"`,
          Accept: "application/json",
        },
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new TransientError(`CallRail ${what} failed: ${(error as Error).name}`);
  }
  const text = await res.text();
  if (!res.ok) throw callrailError(res.status, text, res.headers.get("retry-after"));
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`CallRail ${what} returned ${res.status} with a body that isn't JSON`);
  }
}

/** A path on CallRail's API with its query. */
export function apiUrl(path: string, params: Readonly<Record<string, string>> = {}): URL {
  const url = new URL(`${API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
}

const offsetPage = z
  .object({
    page: z.int().positive(),
    total_pages: z.int().nonnegative(),
  })
  .loose();

/**
 * Every object of an offset-paged list, a page at a time (`page`, `per_page`). Anything but a list
 * fails: read as no rows, a load could replace real ones with nothing.
 */
export async function* listOffset(
  ctx: CallContext,
  path: string,
  key: string,
  params: Readonly<Record<string, string>>,
  what: string,
  /** Stops paging once it returns true for an item (a list sorted newest first, past its range). */
  stopAfter?: (item: unknown) => boolean,
): AsyncGenerator<unknown> {
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await callrailGet(
      ctx,
      apiUrl(path, { ...params, page: String(page), per_page: String(PAGE_SIZE) }),
      what,
    );
    const parsed = offsetPage.safeParse(body);
    const items = (body as Record<string, unknown> | null)?.[key];
    if (!parsed.success || !Array.isArray(items)) {
      throw new PermanentError(`CallRail answered ${what} in an unknown shape`);
    }
    let stop = false;
    for (const item of items) {
      yield item;
      if (stopAfter?.(item)) stop = true;
    }
    if (stop || page >= parsed.data.total_pages || items.length === 0) return;
  }
  throw new PermanentError(`CallRail listed more than ${MAX_PAGES} pages of ${what}`);
}

const relativePage = z
  .object({
    has_next_page: z.boolean(),
    next_page: z.string().nullable().optional(),
  })
  .loose();

/**
 * Every object of a relatively paged list (calls only): the first request carries the filters and
 * `relative_pagination=true`; each later one is the `next_page` URL CallRail gives, which must be
 * on CallRail's API.
 */
export async function* listRelative(
  ctx: CallContext,
  path: string,
  key: string,
  params: Readonly<Record<string, string>>,
  what: string,
): AsyncGenerator<unknown> {
  let url = apiUrl(path, { ...params, relative_pagination: "true", per_page: String(PAGE_SIZE) });
  const seen = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await callrailGet(ctx, url, what);
    const parsed = relativePage.safeParse(body);
    const items = (body as Record<string, unknown> | null)?.[key];
    if (!parsed.success || !Array.isArray(items)) {
      throw new PermanentError(`CallRail answered ${what} in an unknown shape`);
    }
    yield* items;
    const next = parsed.data.next_page;
    if (!parsed.data.has_next_page || !next) return;
    if (seen.has(next)) throw new PermanentError(`CallRail repeated a page listing ${what}`);
    seen.add(next);
    let nextUrl: URL;
    try {
      nextUrl = new URL(next);
    } catch {
      throw new PermanentError(`CallRail gave a next page for ${what} that isn't a URL`);
    }
    url = nextUrl;
  }
  throw new PermanentError(`CallRail listed more than ${MAX_PAGES} pages of ${what}`);
}

/** CallRail's masked ids (`ACC…`, `COM…`, `TRK…`), or an older numeric one. */
const id = z.union([
  z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  z.int().nonnegative().transform(String),
]);

const accountBody = z.object({ id, name: z.string().nullable().optional() }).loose();
const companyBody = z
  .object({
    id,
    name: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    time_zone: z.string().nullable().optional(),
  })
  .loose();

export interface Account {
  id: string;
  name: string;
}

export interface Company {
  id: string;
  accountId: string;
  name: string;
  /** `active` or `disabled`. */
  status: string;
  /** The company's IANA zone, for a submission time without an offset; null when not given. */
  timeZone: string | null;
}

function toCompany(raw: unknown, accountId: string): Company {
  const parsed = companyBody.safeParse(raw);
  if (!parsed.success) throw new PermanentError("CallRail answered a company in an unknown shape");
  const c = parsed.data;
  return {
    id: c.id,
    accountId,
    name: c.name?.trim() || `CallRail company ${c.id}`,
    status: c.status ?? "active",
    timeZone: c.time_zone?.trim() || null,
  };
}

/** Every account the key reaches. */
export async function listAccounts(ctx: CallContext): Promise<Account[]> {
  const accounts: Account[] = [];
  for await (const raw of listOffset(ctx, "/v3/a.json", "accounts", {}, "accounts")) {
    const parsed = accountBody.safeParse(raw);
    if (!parsed.success)
      throw new PermanentError("CallRail answered an account in an unknown shape");
    accounts.push({
      id: parsed.data.id,
      name: parsed.data.name?.trim() || `CallRail account ${parsed.data.id}`,
    });
  }
  return accounts;
}

/** Every company of an account the key reaches. */
export async function listCompanies(ctx: CallContext, accountId: string): Promise<Company[]> {
  const companies: Company[] = [];
  for await (const raw of listOffset(
    ctx,
    `/v3/a/${encodeURIComponent(accountId)}/companies.json`,
    "companies",
    {},
    "companies",
  )) {
    companies.push(toCompany(raw, accountId));
  }
  return companies;
}

/**
 * The connection's company, read under its account, after checking the key still sees both (ADR
 * 0049): a key from another account never mixes two brands. A company CallRail no longer shows
 * the key fails the run.
 */
export async function connectedCompany(
  ctx: CallContext,
  accountId: string,
  companyId: string,
): Promise<Company> {
  let body: unknown;
  try {
    body = await callrailGet(
      ctx,
      apiUrl(
        `/v3/a/${encodeURIComponent(accountId)}/companies/${encodeURIComponent(companyId)}.json`,
      ),
      "the company",
    );
  } catch (error) {
    if (error instanceof PermanentError && /^CallRail 404/.test(error.message)) {
      throw new PermanentError(
        `This CallRail API key can't see company ${companyId} in account ${accountId}. Paste a key from a CallRail user who can see the brand's company`,
      );
    }
    throw error;
  }
  const company = toCompany(body, accountId);
  if (company.id !== companyId) {
    throw new PermanentError(
      `CallRail answered for company ${company.id}, not this connection's company ${companyId}`,
    );
  }
  return company;
}

const trackerBody = z
  .object({
    id,
    name: z.string().nullable().optional(),
    type: z.string(),
    status: z.string().nullable().optional(),
    company: z.object({ id }).loose().nullable().optional(),
    source: z.object({ type: z.string().nullable().optional() }).loose().nullable().optional(),
  })
  .loose();

export interface Tracker {
  id: string;
  name: string;
  type: "source" | "session";
  /** CallRail's source type for a source tracker; null for a session pool. */
  sourceType: string | null;
  status: "active" | "disabled";
  companyId: string | null;
}

/**
 * Every tracker of the account, of either status, by id: names and kinds only. Tracking phone
 * numbers and destinations are never read out of the body.
 */
export async function listTrackers(
  ctx: CallContext,
  accountId: string,
  companyId: string,
): Promise<Map<string, Tracker>> {
  const trackers = new Map<string, Tracker>();
  for await (const raw of listOffset(
    ctx,
    `/v3/a/${encodeURIComponent(accountId)}/trackers.json`,
    "trackers",
    { company_id: companyId },
    "trackers",
  )) {
    const parsed = trackerBody.safeParse(raw);
    if (!parsed.success)
      throw new PermanentError("CallRail answered a tracker in an unknown shape");
    const t = parsed.data;
    // A kind CallRail adds later is left unnamed rather than guessed at.
    if (t.type !== "source" && t.type !== "session") continue;
    const sourceType = t.type === "source" ? t.source?.type?.trim().slice(0, 100) || null : null;
    trackers.set(t.id, {
      id: t.id,
      name: (t.name ?? "").trim().slice(0, 200),
      type: t.type,
      sourceType,
      status: t.status === "disabled" ? "disabled" : "active",
      companyId: t.company?.id ?? null,
    });
  }
  return trackers;
}
