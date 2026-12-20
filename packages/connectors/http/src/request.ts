// A configured request made concrete for one range of days and one page: placeholders filled,
// secrets resolved only for the login's origin, headers checked again after filling.
import { PermanentError, type DateString } from "@backcast/connectors-sdk";
import { refuseUrl } from "@backcast/connector-csv";
import { eachString, isHeaderText, LIMITS, type RequestConfig } from "./config.ts";
import { endOf, formatDate, isNumericFormat } from "./dates.ts";
import {
  fillTemplate,
  onlyPlaceholder,
  TemplateError,
  type Placeholder,
  type Resolve,
} from "./template.ts";

/** Where in the paging a request is. */
export interface PageState {
  page?: number;
  offset?: number;
  cursor?: string;
}

export interface Built {
  method: RequestConfig["method"];
  url: string;
  headers: [string, string][];
  body: string | null;
  /** Whether a secret went into the request: a 401 then means the login's secret was refused. */
  sentSecret: boolean;
}

/** What a request may use: the login's secrets (and derived ones) and the origin they go to. */
export interface Secrets {
  origin: string | null;
  values: Readonly<Record<string, string>>;
}

export interface Range {
  from: DateString;
  to: DateString;
}

/** The origin of a URL, or null. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * The resolver for one request. A secret resolves only when the request goes to the login's
 * origin; anywhere else, building the request fails rather than sending it without one.
 */
function resolver(
  c: RequestConfig,
  range: Range,
  page: PageState,
  secrets: Secrets,
  zone: string,
  target: string,
  used: { secret: boolean },
): Resolve {
  return (p: Placeholder) => {
    switch (p.kind) {
      case "start":
        return formatDate(range.from, c.dateFormat, zone);
      case "end":
        return formatDate(endOf(range.to, c.endExclusive), c.dateFormat, zone);
      case "page":
        return page.page === undefined ? undefined : String(page.page);
      case "offset":
        return page.offset === undefined ? undefined : String(page.offset);
      case "cursor":
        // The first page has no cursor yet: its placeholder is empty.
        return page.cursor ?? "";
      case "secret": {
        if (secrets.origin === null || target !== secrets.origin) {
          throw new PermanentError(
            `the request goes to ${target}, and this login's secrets only go to ${secrets.origin ?? "no host"}`,
          );
        }
        if (!Object.hasOwn(secrets.values, p.name)) {
          throw new PermanentError(`the login has no secret called ${p.name}`);
        }
        used.secret = true;
        return secrets.values[p.name];
      }
    }
  };
}

function filled(text: string, resolve: Resolve, encode?: (v: string) => string): string {
  try {
    return fillTemplate(text, resolve, encode);
  } catch (error) {
    if (error instanceof TemplateError) throw new PermanentError(error.message);
    throw error;
  }
}

/** A JSON body with placeholders replaced inside its string values, never in its raw text. */
function jsonBody(text: string, resolve: Resolve, numericDates: boolean): string {
  const numberFor = (p: Placeholder | null): boolean =>
    p !== null &&
    (((p.kind === "start" || p.kind === "end") && numericDates) ||
      p.kind === "page" ||
      p.kind === "offset");
  const fill = (v: unknown): unknown => {
    if (typeof v === "string") {
      const only = onlyPlaceholder(v);
      const out = filled(v, resolve);
      return numberFor(only) ? Number(out) : out;
    }
    if (Array.isArray(v)) return v.map(fill);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        Object.defineProperty(o, k, { value: fill(x), enumerable: true, writable: true });
      }
      return o;
    }
    return v;
  };
  return JSON.stringify(fill(JSON.parse(text) as unknown));
}

/** True when any string in the JSON text uses a placeholder (so the body changes per request). */
export function jsonUses(text: string, kind: Placeholder["kind"]): boolean {
  let found = false;
  eachString(JSON.parse(text) as unknown, (s) => {
    if (s.includes(`{{${kind}`)) found = true;
  });
  return found;
}

/**
 * The request for a range and page. `nextUrl` replaces the configured URL and query for a next-URL
 * page; it must be on the first request's origin, which the caller checks.
 */
export function buildRequest(
  c: RequestConfig,
  range: Range,
  page: PageState,
  secrets: Secrets,
  zone: string,
  nextUrl?: string,
): Built {
  const used = { secret: false };
  let url: URL;
  if (nextUrl) {
    url = new URL(nextUrl);
  } else {
    // Dates only in the URL, percent-encoded.
    const dateOnly: Resolve = (p) =>
      p.kind === "start" || p.kind === "end"
        ? resolver(c, range, page, secrets, zone, "", used)(p)
        : undefined;
    url = new URL(filled(c.url, dateOnly, encodeURIComponent));
  }
  const why = refuseUrl(url.href);
  if (why) throw new PermanentError(`the URL ${why}`);
  const target = url.origin;
  const resolve = resolver(c, range, page, secrets, zone, target, used);
  // A login with secrets reads only its own origin, whether or not this request uses one.
  if (secrets.origin !== null && target !== secrets.origin) {
    throw new PermanentError(
      `the request goes to ${target}, and this login's secrets only go to ${secrets.origin}`,
    );
  }

  if (!nextUrl) {
    for (const q of c.query) url.searchParams.append(q.name.trim(), filled(q.value, resolve));
  }
  const p = c.pagination;
  const setParam = (name: string | undefined, value: number | string | undefined) => {
    if (name && value !== undefined && value !== "") url.searchParams.set(name, String(value));
  };
  if (p.mode === "page") setParam(p.param, page.page);
  if (p.mode === "offset") {
    setParam(p.param, page.offset);
    setParam(p.limitParam, p.limit);
  }
  if (p.mode === "cursor") setParam(p.param, page.cursor);

  const headers: [string, string][] = [];
  let bytes = 0;
  for (const h of c.headers) {
    const value = filled(h.value, resolve);
    // Checked again after filling: a value put in must not split the request either.
    if (!isHeaderText(value)) {
      throw new PermanentError(`the ${h.name.trim()} header holds characters a header can't`);
    }
    bytes += value.length;
    headers.push([h.name.trim(), value]);
  }
  if (bytes > LIMITS.headerBytes)
    throw new PermanentError("the header values are longer than 8 KB");
  const has = (name: string) => headers.some(([n]) => n.toLowerCase() === name);

  let body: string | null = null;
  if (c.method !== "GET" && c.body.type === "json") {
    body = jsonBody(c.body.text, resolve, isNumericFormat(c.dateFormat));
    if (!has("content-type")) headers.push(["Content-Type", "application/json"]);
  } else if (c.method !== "GET" && c.body.type === "form") {
    const form = new URLSearchParams();
    for (const f of c.body.fields) form.append(f.name.trim(), filled(f.value, resolve));
    body = form.toString();
    if (!has("content-type")) headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
  }
  if (body !== null && Buffer.byteLength(body) > LIMITS.bodyBytes) {
    throw new PermanentError("the request body is larger than 1 MB");
  }
  if (!has("accept")) headers.push(["Accept", "application/json"]);
  return { method: c.method, url: url.href, headers, body, sentSecret: used.secret };
}

/**
 * The request as a log may show it: method, host and path. Never a query, header or body, and not
 * the login's origin as typed either, which the contract harness treats as part of the login.
 */
export function describeRequest(b: Pick<Built, "method" | "url">): string {
  try {
    const u = new URL(b.url);
    return `${b.method} ${u.host}${u.pathname}`;
  } catch {
    return b.method;
  }
}
