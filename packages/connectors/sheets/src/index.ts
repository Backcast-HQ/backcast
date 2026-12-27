// A Google Sheets tab, read into daily rows through the Sheets API. The rows land in raw: there
// is no warehouse table for custom data yet.
import {
  defineConnector,
  defineStream,
  PermanentError,
  type AccountContext,
  type ConnectorContext,
} from "@backcast/connectors-sdk";
import {
  mapColumns,
  tableColumns,
  tableOptions,
  tableRow,
  tableRows,
  TableTooLargeError,
  tooLarge,
  type TableOptions,
  type TableRow,
} from "@backcast/connector-csv";
import { z } from "zod";
import {
  googleCredentials,
  googleIdentity,
  googleJson,
  refreshGoogleToken,
  type GoogleCredentials,
} from "./google.ts";

export { classifyGoogleError } from "./google.ts";

const API = "https://sheets.googleapis.com/v4/spreadsheets";

const config = z.object({
  /** The id from the sheet's URL; `parseSpreadsheetId` finds it in a pasted URL. */
  spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{20,}$/),
  /** An A1 range such as `Leads!A:F`. Default: the whole first tab. */
  range: z.string().min(1).optional(),
  ...tableColumns,
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, GoogleCredentials>;

/** The spreadsheet id in a pasted URL (with or without a `#gid`) or a bare id; null if none. */
export function parseSpreadsheetId(input: string): string | null {
  const text = input.trim();
  // A "publish to the web" link (/d/e/2PACX-...) carries a token the API doesn't accept.
  if (/\/spreadsheets\/d\/e\//.test(text)) return null;
  const fromUrl = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(text)?.[1];
  if (fromUrl) return fromUrl;
  return /^[A-Za-z0-9_-]{20,}$/.test(text) ? text : null;
}

const metadata = z.object({
  spreadsheetId: z.string(),
  properties: z.object({
    title: z.string(),
    locale: z.string().optional(),
  }),
  sheets: z.array(z.object({ properties: z.object({ title: z.string() }) })).optional(),
});

type Reader = Pick<AccountContext<GoogleCredentials>, "credentials" | "http" | "signal">;

async function spreadsheet(ctx: Reader, spreadsheetId: string) {
  const fields = "spreadsheetId,properties(title,locale),sheets.properties.title";
  const url = `${API}/${spreadsheetId}?fields=${encodeURIComponent(fields)}`;
  return metadata.parse(await googleJson(ctx, new Request(url), "Sheets spreadsheet"));
}

/** A tab's name as an A1 range: quoted, with any quote inside it doubled. */
export function tabRange(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

function valuesUrl(spreadsheetId: string, range: string): string {
  return (
    `${API}/${spreadsheetId}/values/${encodeURIComponent(range)}` +
    // Numbers and dates as Sheets holds them, not as the locale displays them.
    "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS"
  );
}

/**
 * How the spreadsheet's locale writes numbers and dates, for cells typed as text. Cells Sheets
 * knows are numbers or dates arrive as numbers and need neither.
 */
export function localeDefaults(locale: string | undefined) {
  const tag = (locale ?? "en_US").replace(/_/g, "-");
  try {
    const decimal = new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === "decimal");
    const parts = new Intl.DateTimeFormat(tag).formatToParts(new Date(Date.UTC(2026, 11, 31)));
    const day = parts.findIndex((p) => p.type === "day");
    const month = parts.findIndex((p) => p.type === "month");
    return {
      decimalSeparator: decimal?.value === "," ? "," : ".",
      dateOrder: day >= 0 && day < month ? "dmy" : "mdy",
    } satisfies Pick<TableOptions, "dateOrder" | "decimalSeparator">;
  } catch {
    return { decimalSeparator: ".", dateOrder: "mdy" } as const;
  }
}

const valuesResponse = z.object({
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).optional(),
});

/** The tab's cells, with the options its locale implies unless the config sets them. */
async function readTable(ctx: Ctx): Promise<{ values: unknown[][]; options: TableOptions }> {
  const meta = await spreadsheet(ctx, ctx.config.spreadsheetId);
  const first = meta.sheets?.[0]?.properties.title;
  if (!ctx.config.range && first === undefined) {
    throw new PermanentError("the spreadsheet has no tabs");
  }
  const range = ctx.config.range ?? tabRange(first ?? "");
  const url = valuesUrl(ctx.config.spreadsheetId, range);
  const body = valuesResponse.parse(await googleJson(ctx, new Request(url), "Sheets values"));
  return {
    values: body.values ?? [],
    options: tableOptions(ctx.config, localeDefaults(meta.properties.locale)),
  };
}

/** The top of one tab, for a person choosing what each column holds before connecting. */
export interface SheetPreview {
  spreadsheetId: string;
  title: string;
  /** Every tab, in the spreadsheet's order. */
  tabs: string[];
  /** The tab read: the one asked for, or the first. */
  tab: string;
  /** The header row and the rows under it, as the stream reads them. */
  values: unknown[][];
  /** How the spreadsheet's locale writes numbers and dates typed as text. */
  defaults: Pick<TableOptions, "dateOrder" | "decimalSeparator">;
}

/**
 * Reads a tab's header row and up to `rows` rows under it (50 by default), with a login's
 * credentials. A tab the spreadsheet doesn't have is a PermanentError; access problems are the
 * usual SDK errors.
 */
export async function previewSheet(
  ctx: Reader,
  spreadsheetId: string,
  opts: { tab?: string | undefined; rows?: number } = {},
): Promise<SheetPreview> {
  const meta = await spreadsheet(ctx, spreadsheetId);
  const tabs = (meta.sheets ?? []).map((s) => s.properties.title);
  const tab = opts.tab ?? tabs[0];
  if (tab === undefined) throw new PermanentError("the spreadsheet has no tabs");
  if (!tabs.includes(tab)) throw new PermanentError("the spreadsheet has no such tab");
  const last = 1 + Math.max(1, Math.min(opts.rows ?? 50, 500));
  const url = valuesUrl(spreadsheetId, `${tabRange(tab)}!1:${last}`);
  const body = valuesResponse.parse(await googleJson(ctx, new Request(url), "Sheets values"));
  return {
    spreadsheetId: meta.spreadsheetId,
    title: meta.properties.title,
    tabs,
    tab,
    values: body.values ?? [],
    defaults: localeDefaults(meta.properties.locale),
  };
}

export const connector = defineConnector<Config, GoogleCredentials>({
  id: "sheets",
  name: "Google Sheets",
  sdkVersion: 1,
  api: {
    version: "v4",
    sunsetsOn: null,
    docsUrl: "https://developers.google.com/workspace/sheets/api/reference/rest",
  },
  configSchema: config,
  credentialsSchema: googleCredentials,
  // Sheets allows 60 reads a minute per user.
  rateLimit: { concurrency: 1, requestsPerMinute: 60 },
  refresh: refreshGoogleToken,
  identityKey: googleIdentity,

  async check(ctx) {
    let table: Awaited<ReturnType<typeof readTable>>;
    try {
      table = await readTable(ctx);
    } catch (error) {
      if (error instanceof TableTooLargeError) return { ok: false, reason: error.message };
      throw error;
    }
    const { values, options } = table;
    const fields = [options.dateColumn, ...options.dimensions, ...options.measures];
    const { missing } = mapColumns(values[0] ?? [], fields);
    if (missing.length > 0) {
      return { ok: false, reason: `the sheet has no column for ${missing.join(", ")}` };
    }
    const reason = tooLarge(values, options);
    return reason === null ? { ok: true } : { ok: false, reason };
  },

  // A hand-kept sheet's days are the brand's reporting days, whatever zone the sheet's owner
  // set, so the connection takes no zone from it. A sheet has no currency either.
  async describeAccount(ctx) {
    const meta = await spreadsheet(ctx, ctx.config.spreadsheetId);
    return {
      id: meta.spreadsheetId,
      name: meta.properties.title,
      timeZone: null,
      currency: null,
    };
  },

  streams: [
    defineStream<Config, GoogleCredentials, TableRow>({
      name: "table_daily",
      grain: "day",
      timeZone: "account",
      // People correct hand-kept sheets for months afterwards (measured at 90 days).
      restatementWindowDays: 90,
      rowSchema: tableRow,
      key: ["key"],
      async read(ctx, { window }) {
        const { values, options } = await readTable(ctx);
        const read = tableRows(values, options, window);
        if (read.undated > 0) {
          ctx.log("sheet rows without a readable date left out", { rows: read.undated });
        }
        if (read.unreadable > 0) {
          ctx.log("sheet cells that aren't numbers read as blank", { cells: read.unreadable });
        }
        return { rows: read.rows, cursor: null };
      },
    }),
  ],
});
