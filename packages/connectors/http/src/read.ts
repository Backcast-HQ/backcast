// Reading a window: split into requests of at most `daysPerRequest` days, each paged until the API
// says there's no more, within the limits on pages, requests and bytes. Secrets are resolved once
// per read, an OAuth token fetched only when a request refers to it, and every row redacted.
import {
  addDays,
  PermanentError,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import type { TableRow } from "@backcast/connector-csv";
import { secretsReferenced, type Config, type Credentials, type RequestConfig } from "./config.ts";
import { clientCredentialsToken } from "./oauth.ts";
import { flatten, parseJson, recordsAt, textAt } from "./records.ts";
import { redactor, secretValues, type Redactor } from "./redact.ts";
import {
  buildRequest,
  describeRequest,
  originOf,
  type Built,
  type PageState,
  type Range,
  type Secrets,
} from "./request.ts";
import { RowAccumulator } from "./rows.ts";
import { send, sleepFor, statusError, type Answer, type TransportOptions } from "./transport.ts";

export const MAX_PAGES = 100;
export const MAX_REQUESTS = 500;
export const MAX_WINDOW_BYTES = 200 * 1024 * 1024;
/** Distinct days and text values one window may land: past it, the mapping breaks rows down too finely. */
export const MAX_WINDOW_ROWS = 100_000;

export interface ReadDeps {
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
  log: (message: string, fields?: Record<string, unknown>) => void;
  sleep?: TransportOptions["sleep"];
  random?: () => number;
}

export interface Prepared {
  secrets: Secrets;
  redact: Redactor;
}

/** The secrets a read may use, derived ones made, and the redactor for all of them. */
export async function prepare(
  c: RequestConfig,
  login: Credentials,
  deps: ReadDeps,
): Promise<Prepared> {
  const derived: Record<string, string> = {};
  if (Object.hasOwn(login.secrets, "username")) {
    const pair = `${login.secrets.username ?? ""}:${login.secrets.password ?? ""}`;
    derived.basic = `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
  }
  const base = redactor(secretValues(login.secrets, derived));
  if (login.oauth && secretsReferenced(c).has("access_token")) {
    try {
      derived.access_token = await clientCredentialsToken(login, transport(deps));
    } catch (error) {
      throw redactError(error, base);
    }
  }
  return {
    secrets: { origin: login.origin ?? null, values: { ...login.secrets, ...derived } },
    redact: redactor(secretValues(login.secrets, derived)),
  };
}

const transport = (deps: ReadDeps): TransportOptions => ({
  http: deps.http,
  signal: deps.signal,
  ...(deps.sleep ? { sleep: deps.sleep } : {}),
  ...(deps.random ? { random: deps.random } : {}),
});

/** An error with any secret in its message replaced. Its class, and so its code, stays. */
export function redactError(error: unknown, r: Redactor): unknown {
  if (error instanceof Error && r.changed(error.message)) error.message = r.text(error.message);
  return error;
}

/** Where paging goes after a page, or null when it's the last. */
export function nextPage(
  c: RequestConfig,
  answer: Answer,
  body: unknown,
  records: readonly unknown[],
  at: PageState,
): { page: PageState; nextUrl?: string } | null {
  const p = c.pagination;
  switch (p.mode) {
    case "none":
      return null;
    case "page":
      return records.length === 0 ? null : { page: { page: (at.page ?? p.first) + 1 } };
    case "offset":
      return records.length < p.limit ? null : { page: { offset: (at.offset ?? 0) + p.limit } };
    case "cursor": {
      const cursor = textAt(body, p.path);
      return cursor === null ? null : { page: { cursor } };
    }
    case "next_url": {
      const raw =
        p.from === "link" ? linkNext(answer.headers.get("link")) : textAt(body, p.path ?? "");
      if (raw === null) return null;
      try {
        return { page: {}, nextUrl: new URL(raw, answer.url).href };
      } catch {
        throw new PermanentError("the next page's URL isn't a URL");
      }
    }
  }
}

/** The first page's state for a mode. */
export function firstPage(c: RequestConfig): PageState {
  const p = c.pagination;
  if (p.mode === "page") return { page: p.first };
  if (p.mode === "offset") return { offset: 0 };
  return {};
}

/**
 * The `rel="next"` URL of a Link header, read by scanning: each `<url>` and the parameters after
 * it up to the next comma outside angle brackets.
 */
export function linkNext(header: string | null): string | null {
  if (!header || header.length > 8192) return null;
  let i = 0;
  while (i < header.length) {
    const open = header.indexOf("<", i);
    if (open < 0) return null;
    const close = header.indexOf(">", open + 1);
    if (close < 0) return null;
    const url = header.slice(open + 1, close);
    const nextLink = header.indexOf("<", close + 1);
    const params = header.slice(close + 1, nextLink < 0 ? header.length : nextLink);
    for (const raw of params.split(";")) {
      const eq = raw.indexOf("=");
      if (eq < 0) continue;
      const key = raw.slice(0, eq).trim().toLowerCase();
      let value = raw.slice(eq + 1).trim();
      if (value.endsWith(",")) value = value.slice(0, -1).trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      if (key === "rel" && value.toLowerCase().split(" ").includes("next")) return url.trim();
    }
    i = close + 1;
  }
  return null;
}

/** What one window has used so far: requests and bytes, against the limits. */
export interface Budget {
  requests: number;
  bytes: number;
}

export interface Page {
  built: Built;
  answer: Answer;
  body: unknown;
  records: unknown[];
  next: { page: PageState; nextUrl?: string } | null;
}

export interface Sent {
  built: Built;
  answer: Answer;
}

/** Sends one page's request, counted against the window's budget. */
export async function sendPage(
  c: RequestConfig,
  range: Range,
  at: PageState,
  prepared: Prepared,
  zone: string,
  deps: ReadDeps,
  budget: Budget,
  nextUrl?: string,
): Promise<Sent> {
  if (budget.requests >= MAX_REQUESTS) {
    throw new PermanentError(`a window needs more than ${MAX_REQUESTS} requests`);
  }
  budget.requests++;
  const built = buildRequest(c, range, at, prepared.secrets, zone, nextUrl);
  const answer = await send(built, transport(deps));
  budget.bytes += answer.size;
  if (budget.bytes > MAX_WINDOW_BYTES) {
    throw new PermanentError(
      `a window's responses add up to more than ${MAX_WINDOW_BYTES / 1024 / 1024} MB`,
    );
  }
  deps.log("http request", {
    request: prepared.redact.text(describeRequest(built)),
    status: answer.status,
    bytes: answer.size,
  });
  return { built, answer };
}

/** A sent page's records and where paging goes next. A status that isn't success throws. */
export function readPage(c: RequestConfig, sent: Sent, at: PageState): Page {
  const { built, answer } = sent;
  const refused = statusError(answer, built.sentSecret);
  if (refused) throw refused;
  const body = parseJson(answer.text);
  const records = recordsAt(body, c.recordsPath);
  return { built, answer, body, records, next: nextPage(c, answer, body, records, at) };
}

/** Sends one page's request and reads its records. */
export async function fetchPage(
  c: RequestConfig,
  range: Range,
  at: PageState,
  prepared: Prepared,
  zone: string,
  deps: ReadDeps,
  budget: Budget,
  nextUrl?: string,
): Promise<Page> {
  return readPage(c, await sendPage(c, range, at, prepared, zone, deps, budget, nextUrl), at);
}

/**
 * Every record of one request's range, page after page, each page folded into the range's rows
 * as it arrives and then let go. `before` is the rows the window already holds, for the limit.
 */
async function rangeRecords(
  c: RequestConfig,
  acc: RowAccumulator,
  prepared: Prepared,
  zone: string,
  deps: ReadDeps,
  budget: Budget,
  pause: () => Promise<void>,
  before: number,
): Promise<void> {
  const { range } = acc;
  const seen = new Set<string>();
  let at = firstPage(c);
  let nextUrl: string | undefined;
  let firstOrigin: string | null = null;
  for (let n = 0; ; n++) {
    if (n >= MAX_PAGES) throw new PermanentError(`a request has more than ${MAX_PAGES} pages`);
    if (budget.requests > 0) await pause();
    const page = await fetchPage(c, range, at, prepared, zone, deps, budget, nextUrl);
    firstOrigin ??= originOf(page.built.url);
    acc.add(page.records.map(flatten));
    if (before + acc.size > MAX_WINDOW_ROWS) {
      throw new PermanentError(
        `a window makes more than ${MAX_WINDOW_ROWS} rows: map fewer text fields, or fewer days per sync`,
      );
    }
    if (!page.next) return;
    const mark = page.next.nextUrl ?? page.next.page.cursor;
    if (mark !== undefined) {
      if (seen.has(mark)) throw new PermanentError("the API sent the same next page twice");
      seen.add(mark);
    }
    if (page.next.nextUrl && originOf(page.next.nextUrl) !== firstOrigin) {
      throw new PermanentError(
        `the next page is on ${originOf(page.next.nextUrl) ?? "another host"}, not ${firstOrigin ?? "the first request's"}`,
      );
    }
    at = page.next.page;
    nextUrl = page.next.nextUrl;
  }
}

/** The window's days as requests of at most `days` days, from `earliest` on. */
export function requestRanges(window: DateWindow, days: number, earliest?: DateString): Range[] {
  const from = earliest && earliest > window.from ? earliest : window.from;
  const out: Range[] = [];
  for (let start = from; start <= window.to; start = addDays(start, days)) {
    const end = addDays(start, days - 1);
    out.push({ from: start, to: end < window.to ? end : window.to });
  }
  return out;
}

export interface WindowRead {
  rows: TableRow[];
  undated: number;
  outside: number;
  unreadable: number;
  /** Rows that had a secret in a text value, now redacted. */
  redacted: number;
  /** Metric values left out for holding a secret. */
  redactedValues: number;
  requests: number;
}

/** Redacts each row's text values. Returns how many rows changed. */
export function redactRows(rows: TableRow[], r: Redactor): number {
  if (!r.active) return 0;
  let changed = 0;
  for (const row of rows) {
    let hit = false;
    for (const [k, v] of Object.entries(row.dimensions)) {
      if (v !== null && r.changed(v)) {
        row.dimensions[k] = r.text(v);
        hit = true;
      }
    }
    if (hit) {
      row.key = r.text(row.key);
      changed++;
    }
  }
  return changed;
}

/** Reads a window into rows, every request through the guarded transport. */
export async function readWindow(
  c: Config,
  login: Credentials,
  zone: string,
  window: DateWindow,
  deps: ReadDeps,
): Promise<WindowRead> {
  const ranges = requestRanges(window, c.daysPerRequest, c.earliestDate);
  const empty = {
    rows: [],
    undated: 0,
    outside: 0,
    unreadable: 0,
    redacted: 0,
    redactedValues: 0,
    requests: 0,
  };
  if (ranges.length === 0) return empty;
  const prepared = await prepare(c, login, deps);
  const budget: Budget = { requests: 0, bytes: 0 };
  const pause = () =>
    c.pauseSeconds > 0
      ? (deps.sleep ?? sleepFor)(c.pauseSeconds * 1000, deps.signal)
      : Promise.resolve();
  const out: WindowRead = { ...empty, rows: [] };
  try {
    for (const range of ranges) {
      const acc = new RowAccumulator(c, range, zone, prepared.redact);
      await rangeRecords(c, acc, prepared, zone, deps, budget, pause, out.rows.length);
      const read = acc.read();
      out.rows.push(...read.rows);
      out.undated += read.undated;
      out.outside += read.outside;
      out.unreadable += read.unreadable;
      out.redactedValues += read.redacted;
    }
  } catch (error) {
    throw redactError(error, prepared.redact);
  }
  out.redacted = redactRows(out.rows, prepared.redact);
  out.requests = budget.requests;
  return out;
}
