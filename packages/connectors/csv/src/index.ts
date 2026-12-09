// A CSV file at a URL, read into daily rows. The rows land in raw: there is no warehouse table
// for custom data yet.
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
import { DELIMITERS, parseCsv } from "./csv.ts";
import { guardedGet, readText, refuseUrl } from "./fetch.ts";
import {
  mapColumns,
  tableColumns,
  tableOptions,
  tableRow,
  tableRows,
  type TableRow,
} from "./table.ts";

export { detectDelimiter, parseCsv } from "./csv.ts";
export { refuseUrl } from "./fetch.ts";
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

/** An Authorization header for a file behind a login, or nothing for a public one. */
const credentials = z.object({ authorization: z.string().min(1).optional() });
type Credentials = z.infer<typeof credentials>;
type Ctx = ConnectorContext<Config, Credentials>;

/** Larger than this and the file is a data dump, not a table a person keeps. */
const MAX_BYTES = 50 * 1024 * 1024;

async function download(ctx: Ctx): Promise<string[][]> {
  const headers: Record<string, string> = { Accept: "text/csv, text/plain;q=0.9, */*;q=0.1" };
  if (ctx.credentials.authorization) headers.Authorization = ctx.credentials.authorization;
  const res = await guardedGet(ctx.http, ctx.config.url, headers, ctx.signal);
  const what = `the CSV URL returned ${res.status}`;
  if (res.status === 401) throw new ReauthRequiredError(what);
  if (res.status === 403) throw new AccessDeniedError(what);
  if (res.status === 429) {
    const after = res.headers.get("retry-after")?.trim() ?? "";
    throw new RateLimitedError(what, /^\d+$/.test(after) ? Number(after) : undefined);
  }
  if (res.status === 408 || res.status >= 500) throw new TransientError(what);
  if (!res.ok) throw new PermanentError(what);
  return parseCsv(await readText(res, MAX_BYTES), ctx.config.delimiter);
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
    const [header = []] = await download(ctx);
    const c = ctx.config;
    const { missing } = mapColumns(header, [c.dateColumn, ...c.dimensions, ...c.measures]);
    return missing.length === 0
      ? { ok: true }
      : { ok: false, reason: `the CSV has no column for ${missing.join(", ")}` };
  },

  // A file has no zone or currency: its days are the client's reporting days.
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
        const read = tableRows(await download(ctx), tableOptions(ctx.config), window);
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
