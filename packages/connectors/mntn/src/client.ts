// Calls to MNTN's Reporting API 3.0 (https://api3.mountain.com/docs). A login is one advertiser's
// API key, sent as the `key` field of every request. Queries are POSTed to /apidata so the key
// travels in the body, not a URL. /apilist has no POST form, so its one call per run carries the
// key as a query parameter; neither the URL nor the key is ever logged or put in an error.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api3.mountain.com";

export const credentialsSchema = z.object({
  /** The advertiser's Reporting API key, from My Account > API in MNTN. */
  apiKey: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** The key with any copy of it cut out of a message: MNTN echoes a key's start in its errors. */
export function scrub(text: string, key: string): string {
  const k = key.trim();
  let out = k ? text.split(k).join("[key]") : text;
  // "The provided API key 'abc123...' is not valid": the quoted prefix goes too.
  out = out.replace(/(API key\s*)'[^']*'/gi, "$1'[key]'");
  return out;
}

const problem = z.object({
  title: z.string().optional(),
  errorCode: z.string().optional(),
});

/**
 * MNTN's error body (RFC 9457 problem details). Only its title and error code are read: its
 * `detail` can quote the key.
 */
function reason(status: number, text: string, key: string): string {
  let parts = "";
  try {
    const parsed = problem.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { title, errorCode } = parsed.data;
      parts = [title, errorCode ? `(${errorCode})` : ""].filter(Boolean).join(" ");
    }
  } catch {
    // Not JSON: the status says enough.
  }
  return scrub(`MNTN ${status}${parts ? `: ${parts.slice(0, 300)}` : ""}`, key);
}

/** Sorts a failed call into an SDK error. */
export function mntnError(
  status: number,
  text: string,
  retryAfter: string | null,
  key: string,
): Error {
  const summary = reason(status, text, key);
  // A key MNTN doesn't accept (INVALID_API_KEY): only a new key mends it.
  if (status === 401) return new ReauthRequiredError(`${summary}. Paste the advertiser's API key`);
  if (status === 403) return new AccessDeniedError(summary);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after > 0 ? after : undefined);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  // 400 (a column or table it doesn't know), 404 and 413 (a query too big to answer at once): the
  // same request fails the same way again.
  return new PermanentError(summary);
}

async function send(ctx: CallContext, request: Request, what: string): Promise<Response> {
  try {
    return await ctx.http(request);
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    const message = scrub((error as Error).message, ctx.credentials.apiKey);
    throw new TransientError(`MNTN ${what} failed: ${message}`);
  }
}

async function json(ctx: CallContext, res: Response, what: string): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) {
    throw mntnError(res.status, text, res.headers.get("retry-after"), ctx.credentials.apiKey);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new TransientError(`MNTN ${what} returned ${res.status} with a body that isn't JSON`);
  }
}

const listBody = z.object({
  tables: z.array(
    z
      .object({
        name: z.string().optional(),
        columns: z
          .array(
            z
              .object({
                name: z.string().optional(),
                table: z.string().optional(),
                fully_qualified_name: z.string().optional(),
              })
              .loose(),
          )
          .default([]),
      })
      .loose(),
  ),
});

/**
 * The columns this advertiser can read, from /apilist, as lowercase `table.column` names. A column
 * is named by its `fully_qualified_name`, or else its table and name.
 */
export async function listColumns(ctx: CallContext): Promise<Set<string>> {
  const url = new URL(`${API_BASE}/apilist`);
  url.searchParams.set("format", "json");
  url.searchParams.set("key", ctx.credentials.apiKey.trim());
  const res = await send(
    ctx,
    new Request(url, { headers: { Accept: "application/json" }, signal: ctx.signal }),
    "column list",
  );
  const parsed = listBody.safeParse(await json(ctx, res, "column list"));
  if (!parsed.success) throw new PermanentError("MNTN answered /apilist in an unknown shape");
  const out = new Set<string>();
  for (const table of parsed.data.tables) {
    for (const column of table.columns) {
      const name =
        column.fully_qualified_name ??
        (column.name ? `${column.table ?? table.name ?? ""}.${column.name}` : "");
      if (name.includes(".") && !name.startsWith(".")) out.add(name.toLowerCase());
    }
  }
  return out;
}

/** A response column's metadata: lowercase table and name, and the alias rows are keyed by. */
export interface ColumnMeta {
  table?: string | undefined;
  name?: string | undefined;
  alias?: string | undefined;
  friendly?: string | undefined;
}

const dataBody = z.object({
  columns: z
    .array(
      z
        .object({
          table: z.string().optional(),
          name: z.string().optional(),
          alias: z.string().optional(),
          friendly: z.string().optional(),
        })
        .loose(),
    )
    .default([]),
  rows: z.array(z.record(z.string(), z.unknown())),
});
export type DataResponse = z.infer<typeof dataBody>;

/** A query's body, without the key, which `queryData` adds. */
export interface DataQuery {
  /** Fully qualified column identifiers, lowercase: `graph.day`, `campaigninfo.id`. */
  data: readonly string[];
  begin: string;
  end: string;
  limit?: number;
  offset?: number;
  sort?: readonly string[];
}

/** One POST of /apidata, as JSON. */
export async function queryData(ctx: CallContext, query: DataQuery): Promise<DataResponse> {
  const res = await send(
    ctx,
    new Request(`${API_BASE}/apidata`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ key: ctx.credentials.apiKey.trim(), format: "json", ...query }),
      signal: ctx.signal,
    }),
    "report",
  );
  const parsed = dataBody.safeParse(await json(ctx, res, "report"));
  // Anything but a list of rows fails: read as no rows, the load would delete the window.
  if (!parsed.success) throw new PermanentError("MNTN answered a report in an unknown shape");
  return parsed.data;
}
