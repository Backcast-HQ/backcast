// The MNTN connector: streaming TV (CTV) campaigns from MNTN's Reporting API 3.0, per campaign and
// day in the advertiser's time zone and currency. One API key reaches one advertiser.

import {
  AccessDeniedError,
  type AccountInfo,
  addDays,
  daysBetween,
  defineConnector,
  defineStream,
  type DateWindow,
  isTimeZone,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  type CallContext,
  type Credentials,
  credentialsSchema,
  listColumns,
  queryData,
} from "./client.ts";
import {
  type CampaignRow,
  campaignRow,
  cellReader,
  columnsFor,
  MEASURES,
  missingRequired,
  OPTIONAL,
  type ReadRow,
  readRow,
  toCampaignRows,
} from "./rows.ts";

export { API_BASE, listColumns, mntnError, queryData, scrub } from "./client.ts";
export {
  amount,
  cellReader,
  columnsFor,
  OPTIONAL,
  readRow,
  REQUIRED,
  toCampaignRows,
  wholeCount,
} from "./rows.ts";
export type { CampaignRow, Credentials, ReadRow };

export const configSchema = z.object({
  /** MNTN's advertiser ID, as `AdvertiserInfo.ID` gives it. */
  advertiserId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "an advertiser ID such as 12345"),
});
export type Config = z.infer<typeof configSchema>;

/** API 3.0's dimensional data starts here; nothing earlier is asked for. */
export const HISTORY_START = "2023-01-01";
/**
 * MNTN documents no cap on a query's range. A month a query keeps one answer small, well inside
 * the synchronous limits it does document (413 past its memory, 504 past its time).
 */
export const MAX_DAYS_PER_REQUEST = 31;
/** Rows per page; a page with fewer is the last. */
export const PAGE_SIZE = 5000;
/** More pages than a month of campaigns can fill: past it, the paging isn't moving. */
const MAX_PAGES = 200;
/**
 * Verified visits and conversions are credited to the impression's day as they happen, inside
 * the advertiser's attribution window (30 days by default), so a day keeps growing for weeks.
 */
const RESTATEMENT_DAYS = 30;
/** A day's data lands about 36 hours after it ends, so yesterday is partial when read. */
const LAG_DAYS = 1;

const ADVERTISER_COLUMNS = {
  id: "advertiserinfo.id",
  name: "advertiserinfo.name",
  currency: "advertiserinfo.currency",
  timeZone: "advertiserinfo.timezone",
} as const;

/**
 * US zone names an advertiser setting may hold instead of an IANA name (an abbreviation, or the
 * Windows name), read as the IANA zone they mean. Abbreviations are matched before the IANA check,
 * as `EST` and `MST` are IANA names too, but fixed offsets that skip daylight saving time.
 */
const US_ZONES: Readonly<Record<string, string>> = {
  eastern: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  et: "America/New_York",
  central: "America/Chicago",
  cst: "America/Chicago",
  cdt: "America/Chicago",
  ct: "America/Chicago",
  mountain: "America/Denver",
  mst: "America/Denver",
  mdt: "America/Denver",
  mt: "America/Denver",
  arizona: "America/Phoenix",
  "us mountain": "America/Phoenix",
  pacific: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pt: "America/Los_Angeles",
  alaska: "America/Anchorage",
  akst: "America/Anchorage",
  hawaii: "Pacific/Honolulu",
  hawaiian: "Pacific/Honolulu",
  hst: "Pacific/Honolulu",
  utc: "UTC",
  gmt: "UTC",
};

/**
 * The advertiser's zone as an IANA name: as MNTN gives it when it's one, a US abbreviation or
 * Windows name read as the zone it means, or null (the connection then reports in UTC).
 */
export function ianaZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  // Split into words rather than strip with a regex, so a long run of spaces stays cheap.
  const words = text.toLowerCase().split(/\s/).filter(Boolean);
  if (words.at(-1) === "time") words.pop();
  if (words.length > 1 && ["standard", "daylight"].includes(words.at(-1) ?? "")) words.pop();
  const alias = US_ZONES[words.join(" ")];
  if (alias) return alias;
  return isTimeZone(text) ? text : null;
}

/**
 * The advertiser's currency: an ISO code as MNTN gives it, or US dollars where it names none (MNTN
 * sells in the US). A value that isn't a code fails, rather than mislabel every amount.
 */
export function currencyOf(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (text === "") return "USD";
  if (!/^[A-Z]{3}$/.test(text)) {
    throw new PermanentError(
      `MNTN gave the advertiser a currency that isn't a code: ${text.slice(0, 20)}`,
    );
  }
  return text;
}

interface Advertiser {
  id: string;
  name: string;
  currency: string;
  timeZone: string | null;
  /** As MNTN gave it, to log when it isn't a zone Backcast can read. */
  rawZone: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The key's advertiser, from `AdvertiserInfo`. A key that reaches several is refused for now. */
export async function readAdvertiser(ctx: CallContext): Promise<Advertiser> {
  const res = await queryData(ctx, {
    data: Object.values(ADVERTISER_COLUMNS),
    begin: HISTORY_START,
    end: today(),
    limit: 50,
  });
  const cell = cellReader(res.columns);
  const found = new Map<string, Advertiser>();
  for (const row of res.rows) {
    const rawId = cell(row, ADVERTISER_COLUMNS.id);
    const id =
      typeof rawId === "number" && Number.isSafeInteger(rawId)
        ? String(rawId)
        : typeof rawId === "string"
          ? rawId.trim()
          : "";
    if (id === "" || found.has(id)) continue;
    const name = cell(row, ADVERTISER_COLUMNS.name);
    const zone = cell(row, ADVERTISER_COLUMNS.timeZone);
    found.set(id, {
      id,
      name: typeof name === "string" && name.trim() ? name.trim() : `MNTN advertiser ${id}`,
      currency: currencyOf(cell(row, ADVERTISER_COLUMNS.currency)),
      timeZone: ianaZone(zone),
      rawZone: typeof zone === "string" ? zone.slice(0, 60) : "",
    });
  }
  const [only, ...more] = found.values();
  if (!only) throw new PermanentError("MNTN returned no advertiser for this key");
  if (more.length > 0) {
    throw new PermanentError(
      "This MNTN key reaches several advertisers; Backcast reads one per key. Use an advertiser's own key",
    );
  }
  return only;
}

function info(a: Advertiser): AccountInfo {
  return { id: a.id, name: a.name, timeZone: a.timeZone, currency: a.currency };
}

/** The key's advertiser, after checking it's the configured one. */
async function configuredAdvertiser(ctx: CallContext & { config: Config }): Promise<Advertiser> {
  const a = await readAdvertiser(ctx);
  if (a.id !== ctx.config.advertiserId) {
    throw new AccessDeniedError(
      `This MNTN key belongs to advertiser ${a.id}, not ${ctx.config.advertiserId}`,
    );
  }
  return a;
}

/** A window cut into spans of at most `days`, oldest first. */
export function spans(window: DateWindow, days = MAX_DAYS_PER_REQUEST): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = addDays(from, days - 1);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

/** What a run learns once and every window reads: the advertiser and the columns offered. */
interface RunFacts {
  advertiser: Advertiser;
  offered: Set<string>;
}

/**
 * Each run's facts. The runner hands one context to every window of a run, so the advertiser and
 * its column list are read once per run, never shared with another connection. A failed read is
 * forgotten, so a retry reads again.
 */
const facts = new WeakMap<object, Promise<RunFacts>>();

function runFacts(
  ctx: CallContext & { config: Config; log: (m: string, f?: Record<string, unknown>) => void },
): Promise<RunFacts> {
  let pending = facts.get(ctx);
  if (pending === undefined) {
    pending = (async () => {
      const advertiser = await configuredAdvertiser(ctx);
      const offered = await listColumns(ctx);
      const missing = missingRequired(offered);
      if (missing.length > 0) {
        throw new PermanentError(`MNTN doesn't offer this advertiser ${missing.join(", ")}`);
      }
      const clicks = offered.has(OPTIONAL.clicks.column);
      ctx.log("mntn columns", {
        clicks,
        notOffered: Object.values(OPTIONAL)
          .map((o) => o.column)
          .filter((c) => !offered.has(c)),
      });
      if (advertiser.timeZone === null) {
        ctx.log("mntn advertiser zone isn't one Backcast reads: days are UTC", {
          zone: advertiser.rawZone,
        });
      }
      return { advertiser, offered };
    })();
    facts.set(ctx, pending);
    pending.catch(() => facts.delete(ctx));
  }
  return pending;
}

/**
 * Every campaign-day report row in a window, a page at a time, sorted so the pages don't shift.
 * Each span's rows must fall inside it: a row outside would be stored on the wrong day.
 */
export async function readDays(
  ctx: CallContext,
  window: DateWindow,
  offered: ReadonlySet<string>,
  pageSize = PAGE_SIZE,
): Promise<ReadRow[]> {
  const data = columnsFor(offered);
  const asked = new Set(data);
  const out: ReadRow[] = [];
  // History before API 3.0's start is never asked for.
  const from = window.from < HISTORY_START ? HISTORY_START : window.from;
  if (from > window.to) return out;
  for (const span of spans({ from, to: window.to })) {
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) {
        throw new PermanentError(`MNTN kept sending pages for ${span.from} to ${span.to}`);
      }
      const res = await queryData(ctx, {
        data,
        begin: span.from,
        end: span.to,
        limit: pageSize,
        offset: page * pageSize,
        sort: ["graph.day asc", "campaigninfo.id asc"],
      });
      const cell = cellReader(res.columns);
      for (const raw of res.rows) {
        let row: ReadRow;
        try {
          row = readRow(raw, cell, asked);
        } catch (error) {
          // The same answer comes back on a retry: fail at once.
          throw new PermanentError(error instanceof Error ? error.message : String(error));
        }
        if (row.date < span.from || row.date > span.to) {
          throw new PermanentError(`MNTN returned ${row.date} for ${span.from} to ${span.to}`);
        }
        out.push(row);
      }
      if (res.rows.length < pageSize) break;
    }
  }
  return out;
}

export const connector = defineConnector<Config, Credentials>({
  id: "mntn",
  name: "MNTN",
  sdkVersion: 1,
  api: {
    // Reporting API 3.0 (spec 3.9.1); API 1.0 stopped returning data on April 1, 2026.
    version: "3.0",
    sunsetsOn: null,
    docsUrl: "https://api3.mountain.com/docs",
  },
  configSchema,
  credentialsSchema,
  // MNTN publishes no rate limits: one request at a time per connection.
  rateLimit: { concurrency: 1 },

  // A key reaches exactly one advertiser.
  listAccounts: async (ctx) => [info(await readAdvertiser(ctx))],

  describeAccount: async (ctx) => info(await configuredAdvertiser(ctx)),

  async check(ctx) {
    try {
      await configuredAdvertiser(ctx);
      return { ok: true };
    } catch (error) {
      if (
        error instanceof AccessDeniedError ||
        error instanceof PermanentError ||
        error instanceof ReauthRequiredError
      ) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_performance_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      reportingLagDays: LAG_DAYS,
      rowSchema: campaignRow,
      key: ["campaignId"],
      measures: MEASURES,
      async read(ctx, { window }) {
        const { advertiser, offered } = await runFacts(ctx);
        const read = await readDays(ctx, window, offered);
        let rows: CampaignRow[];
        try {
          rows = toCampaignRows(read, advertiser.currency);
        } catch (error) {
          throw new PermanentError(error instanceof Error ? error.message : String(error));
        }
        ctx.log("mntn campaigns read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
