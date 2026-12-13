// A CSV file at a URL, read into daily rows. Its number columns load into wh.custom_daily as
// custom metrics (ADR 0015).
import {
  AccessDeniedError,
  defineConnector,
  defineStream,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { DELIMITERS, detectDelimiter, parseCsv } from "./csv.ts";
import { csvTransport } from "./egress.ts";
import { guardedGet, readText, refuseUrl } from "./fetch.ts";
import {
  mapColumns,
  tableColumns,
  tableOptions,
  tableRow,
  tableRows,
  type TableOptions,
  type TableRow,
} from "./table.ts";

export { detectDelimiter, parseCsv } from "./csv.ts";
export { refuseUrl } from "./fetch.ts";
export {
  guardedDispatcher,
  isPublicAddress,
  PrivateAddressError,
  privateAddressIn,
  privateAllowed,
  replayHttp,
  type AddressPolicy,
} from "./egress.ts";
export {
  addDecimal,
  mapColumns,
  normalizeHeader,
  numberText,
  parseDate,
  parseNumber,
  tableColumns,
  tableOptions,
  tableRow,
  tableRows,
  type TableOptions,
  type TableRead,
  type TableRow,
} from "./table.ts";

const config = z.object({
  /** Where the file is. Put any secret in the credentials' Authorization, never in the URL. */
  url: z.url().refine((u) => refuseUrl(u) === null, {
    error: (i) => `the URL ${refuseUrl(String(i.input))}`,
  }),
  /** Default: whichever the header line uses most. */
  delimiter: z.enum(DELIMITERS).optional(),
  ...tableColumns,
});
type Config = z.infer<typeof config>;

/**
 * An Authorization header for files behind a login, with the one origin it may be sent to, or
 * nothing for public files. Without the origin, whoever picks the saved login could send its
 * header to a host of their own.
 */
const credentials = z
  .object({
    // Visible ASCII and spaces only: anything else isn't a header value, and would fail later
    // inside a request with the value in the error.
    authorization: z
      .string()
      .min(1)
      .max(4000)
      .regex(/^[\x20-\x7e]+$/)
      .optional(),
    /** Where the header goes, such as https://reports.example.com. */
    origin: z
      .url()
      .refine((u) => refuseUrl(u) === null && new URL(u).origin === u)
      .optional(),
  })
  // Each needs the other: a host with no header would name a login that reads anywhere.
  .refine((c) => !c.authorization === !c.origin, { path: ["origin"], message: "with a header" });
type Credentials = z.infer<typeof credentials>;
type Ctx = ConnectorContext<Config, Credentials>;

/** Larger than this and the file is a data dump, not a table a person keeps. */
const MAX_BYTES = 50 * 1024 * 1024;

interface Fetcher {
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

async function downloadText(ctx: Fetcher, url: string, login: Credentials): Promise<string> {
  const headers: Record<string, string> = { Accept: "text/csv, text/plain;q=0.9, */*;q=0.1" };
  if (login.authorization) {
    if (new URL(url).origin !== login.origin) {
      throw new PermanentError(`the CSV URL isn't on ${login.origin ?? "the login's host"}`);
    }
    headers.Authorization = login.authorization;
  }
  // On the network, never the platform's fetch as given: the guarded fetch, which checks the
  // address each connection goes to. A test's replay is used as it is.
  const send = csvTransport(ctx.http);
  // Whether the request that answered carried the header: a redirect elsewhere drops it.
  let sentHeader = false;
  const http = (request: Request) => {
    sentHeader = request.headers.has("authorization");
    return send(request);
  };
  const res = await guardedGet(http, url, headers, ctx.signal);
  const what = `the CSV URL returned ${res.status}`;
  // A refused header is the login's to fix. Without one, a file that wants a login says nothing
  // about the other public files: that's this file's problem, never the shared login's.
  if (res.status === 401) {
    throw sentHeader ? new ReauthRequiredError(what) : new AccessDeniedError(what);
  }
  if (res.status === 403) throw new AccessDeniedError(what);
  if (res.status === 429) {
    const after = res.headers.get("retry-after")?.trim() ?? "";
    throw new RateLimitedError(what, /^\d+$/.test(after) ? Number(after) : undefined);
  }
  if (res.status === 408 || res.status >= 500) throw new TransientError(what);
  if (!res.ok) throw new PermanentError(what);
  return readText(res, MAX_BYTES);
}

const downloadConfigured = async (ctx: Ctx) =>
  parseCsv(await downloadText(ctx, ctx.config.url, ctx.credentials), ctx.config.delimiter);

export interface CsvPreview {
  /** The file's name, from its URL. */
  name: string;
  /** The header line and up to `rows` lines under it, as parsed. */
  values: string[][];
  /** How the file most likely writes dates and numbers (see `guessFormat`). Saved in the config. */
  defaults: Pick<TableOptions, "dateOrder" | "decimalSeparator">;
}

/**
 * The top of a CSV file, read the way a sync reads it, for connecting it: the person sees its
 * columns and maps them before there is a config.
 */
export async function previewCsv(
  ctx: Fetcher & { credentials: unknown },
  url: string,
  opts: { rows?: number } = {},
): Promise<CsvPreview> {
  const why = refuseUrl(url);
  if (why) throw new PermanentError(`the CSV URL ${why}`);
  const login = credentials.parse(ctx.credentials);
  const rows = Math.max(1, Math.min(opts.rows ?? 50, 500));
  const text = await downloadText(ctx, url, login);
  const values = parseCsv(text);
  return {
    name: fileName(url),
    values: values.slice(0, 1 + rows),
    defaults: guessFormat(values, detectDelimiter(text)),
  };
}

const SLASHED_DATE = /^(\d{1,2})[./-](\d{1,2})[./-]\d{2,4}$/;

/**
 * How a file writes dates and numbers, from its cells, since a CSV has no locale. A date whose
 * first part is over 12 is day first, one whose second part is, month first. A number whose last
 * `.` or `,` is followed by other than three digits shows which is the decimal mark. Otherwise a
 * semicolon-separated file is European (31.12.2026, 1.234,5) and any other American.
 */
export function guessFormat(
  values: readonly (readonly string[])[],
  delimiter: string,
): Pick<TableOptions, "dateOrder" | "decimalSeparator"> {
  const european = delimiter === ";";
  let dateOrder: TableOptions["dateOrder"] | null = null;
  let decimalSeparator: TableOptions["decimalSeparator"] | null = null;
  for (const row of values.slice(1)) {
    for (const raw of row) {
      const cell = raw.trim();
      const date = SLASHED_DATE.exec(cell);
      if (date) {
        if (!dateOrder && Number(date[1]) > 12) dateOrder = "dmy";
        else if (!dateOrder && Number(date[2]) > 12) dateOrder = "mdy";
        continue;
      }
      const mark = /^[^\d]{0,3}[\d.,\s]*\d([.,])(\d+)[^\d]{0,3}$/.exec(cell);
      if (!decimalSeparator && mark && mark[2]?.length !== 3) {
        decimalSeparator = mark[1] === "," ? "," : ".";
      }
    }
    if (dateOrder && decimalSeparator) break;
  }
  return {
    dateOrder: dateOrder ?? (european ? "dmy" : "mdy"),
    decimalSeparator: decimalSeparator ?? (european ? "," : "."),
  };
}

/** The file's name from its URL, for the connection's label. */
function fileName(url: string): string {
  const { pathname, host } = new URL(url);
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(last) || host;
  } catch {
    return last; // a lone % that isn't an escape
  }
}

export const connector = defineConnector<Config, Credentials>({
  id: "csv",
  name: "CSV file",
  sdkVersion: 1,
  api: { version: "rfc4180", sunsetsOn: null, docsUrl: "https://www.rfc-editor.org/rfc/rfc4180" },
  configSchema: config,
  credentialsSchema: credentials,
  rateLimit: { concurrency: 1 },

  async check(ctx) {
    const [header = []] = await downloadConfigured(ctx);
    const c = ctx.config;
    const { missing } = mapColumns(header, [c.dateColumn, ...c.dimensions, ...c.measures]);
    return missing.length === 0
      ? { ok: true }
      : { ok: false, reason: `the CSV has no column for ${missing.join(", ")}` };
  },

  // A file has no zone or currency: its days are the brand's reporting days.
  describeAccount: async (ctx) => ({
    id: ctx.config.url,
    name: fileName(ctx.config.url),
    timeZone: null,
    currency: null,
  }),

  streams: [
    defineStream<Config, Credentials, TableRow>({
      name: "table_daily",
      grain: "day",
      timeZone: "account",
      // People correct hand-kept tables for months afterwards (measured at 90 days on sheets).
      restatementWindowDays: 90,
      rowSchema: tableRow,
      key: ["key"],
      async read(ctx, { window }) {
        const read = tableRows(await downloadConfigured(ctx), tableOptions(ctx.config), window);
        if (read.undated > 0)
          ctx.log("csv rows without a readable date left out", { rows: read.undated });
        if (read.unreadable > 0) {
          ctx.log("csv cells that aren't numbers read as blank", { cells: read.unreadable });
        }
        return { rows: read.rows, cursor: null };
      },
    }),
  ],
});
