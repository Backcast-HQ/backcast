// Calls to Semrush's API: the Standard (Analytics) API v3 for a domain's monthly figures and
// backlinks, and the Projects API v3 for Position Tracking (https://developer.semrush.com/api/).
// The login is the account's API key, sent as the `key` query parameter, as Semrush requires.
// Neither the key nor a URL holding it is ever logged or put in an error.
//
// Semrush bills API units per line returned (per keyword for Position Tracking): every call here
// says what it costs before it's sent, and a read checks the key's balance (a free call) before it
// starts, so a read that can't be paid for doesn't start (ADR 0022).

import {
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const ANALYTICS_BASE = "https://api.semrush.com/";
export const BACKLINKS_BASE = "https://api.semrush.com/analytics/v1/";
export const PROJECTS_BASE = "https://api.semrush.com/management/v1/projects";
export const REPORTS_BASE = "https://api.semrush.com/reports/v1/projects/";
/** Free: the key's remaining units. */
export const BALANCE_URL = "https://www.semrush.com/users/countapiunits.html";

/** API units each call costs, from Semrush's price list. */
export const PRICE = {
  /** domain_rank_history: per line, a line a month. */
  domainHistoryLine: 10,
  /** backlinks_historical: per line. */
  backlinksLine: 40,
  /** Listing projects, or one project's tracking campaigns: per request. */
  projectsRequest: 100,
  /** tracking_position_organic: per keyword returned. */
  trackedKeyword: 100,
} as const;

export const credentialsSchema = z.object({
  /** The account's API key, from Subscription info, then API units, in Semrush. */
  apiKey: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{16,64}$/, "isn't a Semrush API key"),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/** What Semrush's `ERROR <n> :: <text>` codes mean for a sync. */
const KEY_ERRORS = new Set([110, 120, 402]);
const QUOTA_ERRORS = new Set([131, 132, 134]);

/** The code of a Semrush error body (`ERROR 50 :: NOTHING FOUND`), or null when it isn't one. */
export function semrushErrorCode(text: string): number | null {
  const body = text.trimStart();
  if (!body.startsWith("ERROR")) return null;
  let i = "ERROR".length;
  while (i < body.length && body[i] === " ") i++;
  let digits = "";
  while (i < body.length && digits.length < 6) {
    const ch = body.charAt(i);
    if (ch < "0" || ch > "9") break;
    digits += ch;
    i++;
  }
  return digits === "" ? null : Number(digits);
}

/** A day after `now`, when a spent unit balance is worth checking again. */
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

/**
 * Sorts a Semrush error code into an SDK error, worded for the person who has to act on it. Only
 * the code and fixed words go in the message: Semrush's own text can quote the request.
 */
export function semrushError(code: number, what: string): Error {
  if (KEY_ERRORS.has(code)) {
    return new ReauthRequiredError(
      `Semrush doesn't accept this API key (ERROR ${code}). Copy the key from Subscription info, then API units, in Semrush and add it as a login`,
    );
  }
  if (code === 130) {
    return new PermanentError(
      "The Semrush plan behind this key has no API access (ERROR 130): the API needs a Business plan with API units",
    );
  }
  if (QUOTA_ERRORS.has(code)) {
    return new QuotaExhaustedError(
      `Semrush has no API units left for this key (ERROR ${code}): buy more units in Semrush, and Backcast reads ${what} again`,
      tomorrow(),
    );
  }
  if (code === 133) {
    return new PermanentError(
      `The Semrush plan behind this key can't read this market's database (ERROR 133), so ${what} can't be read: pick a market the plan includes`,
    );
  }
  if (code === 135) {
    return new PermanentError(
      `Semrush no longer offers ${what} to this key (ERROR 135): its subscription may have ended`,
    );
  }
  if (code === 429) return new RateLimitedError(`Semrush asked to slow down (ERROR 429)`, 2);
  if (code === 500) return new TransientError(`Semrush had an internal error (ERROR 500)`);
  return new PermanentError(`Semrush refused the request for ${what} (ERROR ${code})`);
}

/** Sorts a failed HTTP status into an SDK error, for the JSON APIs. */
export function statusError(status: number, what: string): Error {
  if (status === 401) return semrushError(120, what);
  if (status === 403) {
    return new PermanentError(
      `Semrush refused ${what} (HTTP 403): the key's account may not include it`,
    );
  }
  if (status === 429) return new RateLimitedError(`Semrush asked to slow down (HTTP 429)`, 2);
  if (status >= 500 || status === 408) return new TransientError(`Semrush ${status} for ${what}`);
  return new PermanentError(`Semrush refused the request for ${what} (HTTP ${status})`);
}

/** The URL with the key added last, so nothing logs it by accident. */
function withKey(url: URL, ctx: CallContext): Request {
  url.searchParams.set("key", ctx.credentials.apiKey);
  return new Request(url, { signal: ctx.signal });
}

async function send(ctx: CallContext, url: URL, what: string): Promise<Response> {
  let res: Response;
  try {
    res = await ctx.http(withKey(url, ctx));
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    // Never the cause's message: a fetch error can quote the URL, and the key is in it.
    throw new TransientError(`Semrush didn't answer for ${what}`);
  }
  return res;
}

/**
 * A text report (the Standard API's semicolon-separated lines): its rows by header, or none when
 * Semrush has nothing for the request (ERROR 50), which is no data, not an error.
 */
export async function textReport(
  ctx: CallContext,
  url: URL,
  what: string,
): Promise<Record<string, string>[]> {
  const res = await send(ctx, url, what);
  const text = await res.text();
  const code = semrushErrorCode(text);
  if (code === 50) return [];
  if (code !== null) throw semrushError(code, what);
  if (!res.ok) throw statusError(res.status, what);
  return parseReport(text);
}

/**
 * Parses Semrush's report text: a header line, then a line per row, fields split by `;`, each
 * optionally wrapped in double quotes. Blank lines are skipped. Values are data, never instructions.
 */
export function parseReport(text: string): Record<string, string>[] {
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const [head, ...rest] = lines.filter((l) => l.trim() !== "");
  if (head === undefined) return [];
  const names = splitLine(head);
  return rest.map((line) => {
    const fields = splitLine(line);
    return Object.fromEntries(names.map((n, i) => [n, fields[i] ?? ""]));
  });
}

function splitLine(line: string): string[] {
  return line.split(";").map((f) => {
    const t = f.trim();
    return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
  });
}

/** A JSON answer from the Projects API, or the error it stands for. */
export async function jsonCall(ctx: CallContext, url: URL, what: string): Promise<unknown> {
  const res = await send(ctx, url, what);
  const text = await res.text();
  const code = semrushErrorCode(text);
  if (code !== null) throw semrushError(code, what);
  if (!res.ok) {
    // The Projects API words its errors as JSON; an `error.code` of Semrush's own is read too.
    const own = jsonErrorCode(text);
    throw own !== null ? semrushError(own, what) : statusError(res.status, what);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new PermanentError(`Semrush sent ${what} Backcast couldn't read`);
  }
}

const jsonError = z
  .object({ error: z.object({ code: z.union([z.number(), z.string()]) }).loose() })
  .loose();

function jsonErrorCode(text: string): number | null {
  try {
    const parsed = jsonError.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    const n = Number(parsed.data.error.code);
    return Number.isInteger(n) ? n : null;
  } catch {
    return null;
  }
}

/** The key's remaining API units: a free call. Throws when Semrush refuses the key. */
export async function unitBalance(ctx: CallContext): Promise<number> {
  const res = await send(ctx, new URL(BALANCE_URL), "the unit balance");
  const text = await res.text();
  const code = semrushErrorCode(text);
  if (code !== null) throw semrushError(code, "the unit balance");
  if (!res.ok) throw statusError(res.status, "the unit balance");
  // Semrush may group thousands ("1, 000"): only the digits count.
  let digits = "";
  for (const ch of text.trim()) {
    if (ch >= "0" && ch <= "9") digits += ch;
    else if (ch !== "," && ch !== " " && ch !== ".") break;
  }
  if (digits === "") throw new PermanentError("Semrush sent a unit balance Backcast couldn't read");
  return Number(digits);
}

/**
 * Refuses to start a read the key's units can't pay for, so a read never stops halfway through a
 * spend. Checked against Semrush's own balance, read for free.
 */
export async function assertUnits(ctx: CallContext, needed: number, what: string): Promise<void> {
  if (needed <= 0) return;
  const balance = await unitBalance(ctx);
  if (balance < needed) {
    throw new QuotaExhaustedError(
      `Semrush has ${balance} API units left for this key, and reading ${what} needs about ${needed}: buy more units in Semrush, and Backcast reads it again`,
      tomorrow(),
    );
  }
}
