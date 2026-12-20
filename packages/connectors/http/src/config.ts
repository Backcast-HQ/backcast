// What an HTTP request connection is (ADR 0027): a login holds named secrets and the one origin
// they may go to; the connection's config holds the request, which every member who sees the
// connection can read, with secrets kept out of it by reference (`{{secret.api_key}}`).
import { isDateString, isTimeZone } from "@backcast/connectors-sdk";
import { normalizeHeader, refuseUrl, tableColumns } from "@backcast/connector-csv";
import { z } from "zod";
import { DATE_FORMATS } from "./dates.ts";
import { parsePath } from "./records.ts";
import {
  describe,
  isSecretName,
  parseTemplate,
  placeholdersIn,
  TemplateError,
  type Placeholder,
} from "./template.ts";

export const METHODS = ["GET", "POST", "PUT", "PATCH"] as const;

export const LIMITS = {
  headers: 30,
  query: 50,
  headerBytes: 8 * 1024,
  bodyBytes: 1024 * 1024,
  formFields: 100,
} as const;

/** Secret names the connector derives itself: never typed into a login. */
export const DERIVED_SECRETS = ["basic", "access_token"] as const;

/** An RFC 9110 token: what a header name may be. */
export function isToken(name: string): boolean {
  if (name.length === 0 || name.length > 100) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    const alnum = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    if (!alnum && !"!#$%&'*+-.^_`|~".includes(name.charAt(i))) return false;
  }
  return true;
}

/** Visible ASCII and spaces: what a header value may be, so no CR or LF can split a request. */
export function isHeaderText(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

const OWNED_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "upgrade",
  "expect",
  "x-http-method-override",
  "x-http-method",
  "x-method-override",
]);

/**
 * Why a header may not be set in a config, or null. The connector owns the framing, proxy and
 * method-override headers, and any header that `Connection` names.
 */
export function refusedHeader(name: string, named: ReadonlySet<string> = new Set()): string | null {
  const lower = name.toLowerCase();
  if (name.startsWith(":")) return `${name} is a pseudo-header`;
  if (!isToken(name)) return `${name.slice(0, 60)} isn't a header name`;
  if (OWNED_HEADERS.has(lower) || lower.startsWith("proxy-") || named.has(lower)) {
    return `${name} is set by Backcast, not the request`;
  }
  return null;
}

const pair = z.object({ name: z.string().max(200), value: z.string().max(LIMITS.bodyBytes) });
export type Pair = z.infer<typeof pair>;

const body = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  /** Raw JSON text, which must parse. Placeholders are filled inside its string values. */
  z.object({ type: z.literal("json"), text: z.string().min(1).max(LIMITS.bodyBytes) }),
  z.object({ type: z.literal("form"), fields: z.array(pair).max(LIMITS.formFields) }),
]);
export type Body = z.infer<typeof body>;

const name = z.string().trim().min(1).max(100);

const pagination = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("none") }),
  /** The page number goes in `param`, or wherever `{{page}}` is written. */
  z.object({
    mode: z.literal("page"),
    param: name.optional(),
    first: z.union([z.literal(0), z.literal(1)]),
  }),
  /** The offset goes in `param` (or `{{offset}}`), and `limitParam` asks for `limit` records. */
  z.object({
    mode: z.literal("offset"),
    param: name.optional(),
    limitParam: name.optional(),
    limit: z.int().min(1).max(10_000),
  }),
  /** The cursor at `path` in the response goes back in `param` (or `{{cursor}}`). */
  z.object({
    mode: z.literal("cursor"),
    path: z.string().trim().min(1).max(200),
    param: name.optional(),
  }),
  /** The next page's URL at `path` in the response, or the `Link` header's rel="next". */
  z.object({
    mode: z.literal("next_url"),
    from: z.enum(["body", "link"]),
    path: z.string().trim().max(200).optional(),
  }),
]);
export type Pagination = z.infer<typeof pagination>;

/** The request, without what it maps: enough for a test request. */
export const requestShape = {
  method: z.enum(METHODS),
  /** https, no login in it. `{{start}}` and `{{end}}` may appear in its path and query. */
  url: z.string().trim().min(1).max(2000),
  headers: z.array(pair).max(LIMITS.headers),
  query: z.array(pair).max(LIMITS.query),
  body,
  dateFormat: z.enum(DATE_FORMATS),
  /** `{{end}}` is the day after the last day read, for APIs whose ranges end before it. */
  endExclusive: z.boolean(),
  /** The runner's window is read in requests of at most this many days. */
  daysPerRequest: z.int().min(1).max(31),
  /** Days before this aren't requested: the API has no data for them. */
  earliestDate: z.string().refine(isDateString, "YYYY-MM-DD").optional(),
  pagination,
  /** Where the records are, such as `data.rows` or `results[0].items`; empty for the whole body. */
  recordsPath: z.string().trim().max(200),
  /** A pause between requests, for APIs with a low limit. */
  pauseSeconds: z.int().min(0).max(60),
};

/** The zone the API reports days in, kept on the connection as its account zone. */
const timeZone = z.string().refine(isTimeZone, "an IANA time zone");

const label = z.string().trim().min(1).max(100);

/** What a record's fields become: the table connectors' columns, by field path. */
const mapping = {
  ...tableColumns,
  /** The date field's path, or absent when each record takes the request's own day. */
  dateColumn: z.string().min(1).optional(),
  /** Each record is dated by its request, for APIs that return a range's totals with no date. */
  dateFromRequest: z.boolean().optional(),
  /** A label per mapped field: its header in the warehouse, and so its `custom.` key. */
  labels: z.record(z.string(), label).optional(),
  timeZone: timeZone.optional(),
};

/** A config's problems, added to the zod context with a path and a message. */
type Issue = { path: (string | number)[]; message: string };

const URL_PLACEHOLDERS = new Set(["start", "end"]);

/** What's wrong with a request config, beyond its shape. */
export function requestProblems(c: RequestConfig): Issue[] {
  const issues: Issue[] = [];
  const allowed = new Set(["start", "end", "secret", pageKind(c.pagination)].filter(Boolean));
  const check = (text: string, path: Issue["path"], kinds: ReadonlySet<string>) => {
    let found: Placeholder[];
    try {
      found = placeholdersIn(text);
    } catch (error) {
      if (error instanceof TemplateError) issues.push({ path, message: error.message });
      else throw error;
      return;
    }
    for (const p of found) {
      if (!kinds.has(p.kind)) {
        issues.push({
          path,
          message:
            p.kind === "secret"
              ? "a secret can't go in the URL, which every member sees: use a query parameter"
              : `${describe(p)} can't be used here`,
        });
      }
    }
  };

  // The URL as it will be sent, with placeholders standing in for dates.
  check(c.url, ["url"], URL_PLACEHOLDERS);
  let sample = "";
  try {
    sample = parseTemplate(c.url)
      .map((p) => (typeof p === "string" ? p : "2026-01-01"))
      .join("");
  } catch {
    // reported above
  }
  const why = sample ? refuseUrl(sample) : null;
  if (why) issues.push({ path: ["url"], message: `the URL ${why}` });

  const connectionNamed = new Set<string>();
  for (const h of c.headers) {
    if (h.name.toLowerCase() === "connection") {
      for (const n of h.value.split(",")) connectionNamed.add(n.trim().toLowerCase());
    }
  }
  let headerBytes = 0;
  c.headers.forEach((h, i) => {
    const refused = refusedHeader(h.name.trim(), connectionNamed);
    if (refused) issues.push({ path: ["headers", i, "name"], message: refused });
    if (!isHeaderText(h.value)) {
      issues.push({
        path: ["headers", i, "value"],
        message: `the ${h.name.slice(0, 60)} header holds characters a header can't`,
      });
    }
    headerBytes += h.value.length;
    check(h.value, ["headers", i, "value"], allowed);
  });
  if (headerBytes > LIMITS.headerBytes) {
    issues.push({ path: ["headers"], message: "the header values are longer than 8 KB" });
  }
  c.query.forEach((q, i) => {
    if (q.name.trim() === "") issues.push({ path: ["query", i, "name"], message: "needs a name" });
    check(q.value, ["query", i, "value"], allowed);
  });

  if (c.body.type !== "none" && c.method === "GET") {
    issues.push({ path: ["body"], message: "a GET request has no body" });
  }
  if (c.body.type === "json") {
    try {
      JSON.parse(c.body.text);
      eachString(JSON.parse(c.body.text) as unknown, (s) => check(s, ["body", "text"], allowed));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      issues.push({ path: ["body", "text"], message: "the JSON body isn't valid JSON" });
    }
  }
  if (c.body.type === "form") {
    c.body.fields.forEach((f, i) => check(f.value, ["body", "fields", i, "value"], allowed));
  }

  const p = c.pagination;
  if (p.mode === "cursor" || (p.mode === "next_url" && p.from === "body")) {
    const path = p.mode === "cursor" ? p.path : (p.path ?? "");
    if (!path || parsePath(path) === null) {
      issues.push({ path: ["pagination", "path"], message: "isn't a path such as meta.next" });
    }
  }
  if (parsePath(c.recordsPath) === null) {
    issues.push({
      path: ["recordsPath"],
      message: "isn't a path such as data.rows or results[0].items",
    });
  }
  return issues;
}

function pageKind(p: Pagination): string {
  if (p.mode === "page") return "page";
  if (p.mode === "offset") return "offset";
  if (p.mode === "cursor") return "cursor";
  return "";
}

/** Calls `fn` with each string value in parsed JSON (never object keys). */
export function eachString(value: unknown, fn: (s: string) => void): void {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === "string") fn(v);
    else if (Array.isArray(v)) stack.push(...v);
    else if (v && typeof v === "object") stack.push(...Object.values(v));
  }
}

/** The secrets a request refers to. */
export function secretsReferenced(c: RequestConfig): Set<string> {
  const names = new Set<string>();
  const add = (text: string) => {
    try {
      for (const p of placeholdersIn(text)) if (p.kind === "secret") names.add(p.name);
    } catch {
      // a config that doesn't parse is refused elsewhere
    }
  };
  for (const h of c.headers) add(h.value);
  for (const q of c.query) add(q.value);
  if (c.body.type === "form") for (const f of c.body.fields) add(f.value);
  if (c.body.type === "json") {
    try {
      eachString(JSON.parse(c.body.text) as unknown, add);
    } catch {
      // refused elsewhere
    }
  }
  return names;
}

/** The header each mapped field is read under: its label, or else its path. */
export function headerOf(c: Pick<Config, "labels">, field: string): string {
  const labels = c.labels ?? {};
  return Object.hasOwn(labels, field) ? (labels[field] ?? field) : field;
}

function mappingProblems(c: Config): Issue[] {
  const issues: Issue[] = [];
  if (c.dateFromRequest) {
    if (c.daysPerRequest !== 1) {
      issues.push({
        path: ["dateFromRequest"],
        message: "records can take their request's day only with one day per request",
      });
    }
  } else if (!c.dateColumn) {
    issues.push({ path: ["dateColumn"], message: "choose the field that dates each record" });
  }
  const fields = [
    ...(c.dateColumn && !c.dateFromRequest ? [c.dateColumn] : []),
    ...c.dimensions,
    ...c.measures,
  ];
  if (new Set(fields).size !== fields.length) {
    issues.push({ path: ["measures"], message: "maps a field twice" });
  }
  // Two headers the table reader can't tell apart would read, and sum, one field twice.
  const headers = [...c.dimensions, ...c.measures].map((f) => normalizeHeader(headerOf(c, f)));
  if (new Set(headers).size !== headers.length || headers.some((h) => h === "")) {
    issues.push({
      path: ["labels"],
      message: "two fields have the same label, or a label has no letters or digits",
    });
  }
  return issues;
}

const refineWith =
  <T>(problems: (c: T) => Issue[]) =>
  (c: T, ctx: z.RefinementCtx) => {
    for (const i of problems(c)) ctx.addIssue({ code: "custom", path: i.path, message: i.message });
  };

export const requestConfig = z.object(requestShape).superRefine(refineWith(requestProblems));
export type RequestConfig = z.infer<z.ZodObject<typeof requestShape>>;

export const config = z
  .object({ ...requestShape, ...mapping })
  .superRefine(refineWith((c: Config) => [...requestProblems(c), ...mappingProblems(c)]));
export type Config = z.infer<z.ZodObject<typeof requestShape & typeof mapping>>;

/** Defaults a person doesn't have to choose. */
export const REQUEST_DEFAULTS: Omit<RequestConfig, "url"> = {
  method: "GET",
  headers: [],
  query: [],
  body: { type: "none" },
  dateFormat: "YYYY-MM-DD",
  endExclusive: false,
  daysPerRequest: 31,
  pagination: { mode: "none" },
  recordsPath: "",
  pauseSeconds: 0,
};

/** No control characters: a secret may go in a header, where CR or LF would split the request. */
const secretValue = z
  .string()
  .max(4000)
  .refine(isHeaderText, "holds characters a request can't carry");

/** The origin a login's secrets may go to: `https://host[:port]`, nothing more. */
export const originSchema = z.string().refine((u) => {
  try {
    return refuseUrl(u) === null && new URL(u).origin === u;
  } catch {
    return false;
  }
}, "must be an https origin, such as https://api.example.com");

/**
 * A login: named secrets, and the one origin they may be sent to. OAuth2 client credentials name
 * a token URL too, whose origin the login allows as well; its client ID and secret are the
 * `client_id` and `client_secret` secrets, and the token it gets is `{{secret.access_token}}`.
 */
export const credentials = z
  .object({
    origin: originSchema.optional(),
    /** The preset the login was made with, for the wizard's first headers. Never a secret. */
    auth: z.enum(["none", "bearer", "basic", "api_key", "oauth2", "custom"]).optional(),
    secrets: z
      .record(z.string().refine(isSecretName, "lowercase letters, digits and _"), secretValue)
      .refine((s) => Object.keys(s).length <= 20, "at most 20 secrets")
      .refine(
        (s) => !DERIVED_SECRETS.some((d) => Object.hasOwn(s, d)),
        "basic and access_token are made by Backcast",
      )
      .refine(
        (s) => Object.entries(s).every(([k, v]) => v !== "" || k === "password"),
        "only a password may be empty",
      ),
    oauth: z
      .object({
        tokenUrl: z.url().refine((u) => refuseUrl(u) === null, "must be https"),
        scope: z.string().max(1000).refine(isHeaderText).optional(),
        clientAuth: z.enum(["basic", "body"]),
      })
      .optional(),
  })
  .refine((c) => Object.keys(c.secrets).length === 0 || c.origin !== undefined, {
    path: ["origin"],
    message: "a login with secrets names the origin they go to",
  })
  .refine(
    (c) =>
      !c.oauth ||
      (Object.hasOwn(c.secrets, "client_id") && Object.hasOwn(c.secrets, "client_secret")),
    { path: ["oauth"], message: "client credentials need client_id and client_secret" },
  );
export type Credentials = z.infer<typeof credentials>;

/** The secret names a login offers, derived ones included. Never their values. */
export function secretNames(login: Credentials): string[] {
  const names = Object.keys(login.secrets);
  if (Object.hasOwn(login.secrets, "username")) names.push("basic");
  if (login.oauth) names.push("access_token");
  return names.sort();
}
