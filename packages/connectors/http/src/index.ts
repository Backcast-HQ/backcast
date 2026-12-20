// An HTTP request connector a team configures itself (ADR 0027): daily numbers from a JSON API,
// landed in wh.custom_daily exactly as CSV files and sheets are. One `table_daily` stream whose rows
// are the table connectors' `tableRow`; the warehouse mapping is the sheets one with
// `provider: "http"`. Every request goes through `ctx.http`, which only reaches addresses the
// egress guard allows (ADR 0040).
import { createHash } from "node:crypto";
import { defineConnector, defineStream, type ConnectorContext } from "@backcast/connectors-sdk";
import { tableRow, type TableRow } from "@backcast/connector-csv";
import {
  config,
  credentials,
  type Config,
  type Credentials,
  type RequestConfig,
} from "./config.ts";
import { readWindow, type ReadDeps } from "./read.ts";
import { testRequest } from "./preview.ts";

export {
  config,
  credentials,
  DERIVED_SECRETS,
  isHeaderText,
  isToken,
  LIMITS,
  METHODS,
  originSchema,
  refusedHeader,
  REQUEST_DEFAULTS,
  requestConfig,
  secretNames,
  secretsReferenced,
  headerOf,
  type Body,
  type Config,
  type Credentials,
  type Pagination,
  type Pair,
  type RequestConfig,
} from "./config.ts";
export { DATE_FORMATS, type DateFormat } from "./dates.ts";
export {
  linkNext,
  requestRanges,
  MAX_PAGES,
  MAX_REQUESTS,
  MAX_WINDOW_BYTES,
  MAX_WINDOW_ROWS,
} from "./read.ts";
export { parsePath, MAX_FIELDS, MAX_NESTING } from "./records.ts";
export { REDACTED } from "./redact.ts";
export {
  lastWeek,
  testRequest,
  SAMPLE_CHARS,
  SAMPLE_RECORDS,
  type FieldColumn,
  type MappedPreview,
  type TestMapping,
  type TestOptions,
  type TestResult,
} from "./preview.ts";
export { isSecretName } from "./template.ts";

type Ctx = ConnectorContext<Config, Credentials>;

const deps = (ctx: Pick<Ctx, "http" | "signal" | "log">): ReadDeps => ({
  http: ctx.http,
  signal: ctx.signal,
  log: ctx.log,
});

/**
 * A connection's id for a request: its origin and path, and a hash of what picks its records (the
 * method, the whole URL, the query and the body), so two reports from one endpoint are two
 * connections, and connecting the same request again changes its mapping. Headers aren't part of
 * it: they carry the login, not the report.
 */
export function requestId(c: Pick<RequestConfig, "method" | "url" | "query" | "body">): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([c.method, c.url, c.query, c.body]))
    .digest("hex")
    .slice(0, 12);
  let where = c.url;
  try {
    const u = new URL(c.url);
    where = `${u.host}${u.pathname}`;
  } catch {
    // a URL with placeholders in its host is refused before this matters
  }
  return `${Array.from(where).slice(0, 180).join("")}#${hash}`;
}

/** A name for a request, from its URL: host and path. */
export function requestName(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return "HTTP request";
  }
}

export const connector = defineConnector<Config, Credentials>({
  id: "http",
  name: "HTTP request",
  sdkVersion: 1,
  api: {
    version: "json",
    sunsetsOn: null,
    docsUrl: "https://docs.backcasthq.com/connectors/http",
  },
  configSchema: config,
  credentialsSchema: credentials,
  // One request at a time per connection; the config may add a pause between them.
  rateLimit: { concurrency: 1 },

  async check(ctx) {
    const result = await testRequest(ctx.config, ctx.credentials, ctx.accountTimeZone, deps(ctx));
    if (result.problem) return { ok: false, reason: result.problem };
    const c = ctx.config;
    const fields = new Set(result.columns.map((col) => col.field));
    const mapped = [
      ...(c.dateFromRequest ? [] : [c.dateColumn ?? ""]),
      ...c.dimensions,
      ...c.measures,
    ];
    const missing = mapped.filter((f) => !fields.has(f));
    // No records in the last week says nothing about the fields: some APIs have quiet weeks.
    return result.records === 0 || missing.length === 0
      ? { ok: true }
      : { ok: false, reason: `the response has no field ${missing.join(", ")}` };
  },

  // The zone is the one the team said the API reports days in; an API has no currency.
  describeAccount: async (ctx) => ({
    id: requestId(ctx.config),
    name: requestName(ctx.config.url),
    timeZone: ctx.config.timeZone ?? null,
    currency: null,
  }),

  streams: [
    defineStream<Config, Credentials, TableRow>({
      name: "table_daily",
      grain: "day",
      timeZone: "account",
      // Most APIs correct conversions and late data within a month; 90 days, as sheets use, would
      // triple the requests every sync for numbers a machine wrote (ADR 0027).
      restatementWindowDays: 30,
      backfillDays: 365,
      rowSchema: tableRow,
      key: ["key"],
      async read(ctx, { window }) {
        const read = await readWindow(
          ctx.config,
          ctx.credentials,
          ctx.accountTimeZone,
          window,
          deps(ctx),
        );
        if (read.undated > 0)
          ctx.log("http records without a readable date left out", { records: read.undated });
        if (read.outside > 0)
          ctx.log("http records dated outside their request left out", { records: read.outside });
        if (read.unreadable > 0)
          ctx.log("http values that aren't numbers read as blank", { values: read.unreadable });
        if (read.redactedValues > 0) {
          ctx.log("http metric values with a secret left out", { values: read.redactedValues });
        }
        if (read.redacted > 0)
          ctx.log("http rows with a secret in a text value redacted", { rows: read.redacted });
        return { rows: read.rows, cursor: null };
      },
    }),
  ],
});
