// The Choozle connector: programmatic display, video and CTV campaigns from Choozle's Outbound
// Reporting API, per campaign and day in UTC and US dollars.

import {
  AccessDeniedError,
  type AccountInfo,
  addDays,
  daysBetween,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import type { DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  type CallContext,
  choozleGet,
  type Credentials,
  credentialsSchema,
  signIn,
} from "./client.ts";
import {
  type AdGroupActionsRow,
  adGroupActionsRow,
  type AdGroupReportRow,
  adGroupReportRow,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  CURRENCY,
  type ReportRow,
  reportRow,
  toAdGroupActionsRows,
  toAdGroupReportRows,
  toCampaignActionsRows,
  toCampaignReportRows,
  withoutAdGroup,
} from "./rows.ts";

export { API_BASE, choozleError, signature, signIn, timestamp } from "./client.ts";
export {
  addDecimals,
  amount,
  toAdGroupActionsRows,
  toAdGroupReportRows,
  toCampaignActionsRows,
  toCampaignReportRows,
  withoutAdGroup,
} from "./rows.ts";
export type { AdGroupActionsRow, AdGroupReportRow } from "./rows.ts";
export type { CampaignActionsRow, CampaignReportRow, Credentials, ReportRow };

export const configSchema = z.object({
  /** The Choozle account id, digits only. */
  accountId: z.string().regex(/^\d{1,20}$/, "an account id such as 4821"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Choozle documents no restatement window, and its conversions are post-view as well as
 * post-click, so a day's count grows after the day. Thirty days are re-read every run; it's one
 * report request per account, so the width costs nothing.
 */
const RESTATEMENT_DAYS = 30;
/**
 * The API documents no cap on a report's date range and no paging. A month a request keeps any one
 * answer small enough that an undocumented cap would show.
 */
export const MAX_DAYS_PER_REQUEST = 31;

const account = z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String),
  name: z.string().nullish(),
});
type Account = z.infer<typeof account>;
const accountsBody = z.object({ accounts: z.array(z.unknown()).default([]) });

function info(a: Account): AccountInfo {
  return {
    id: a.id,
    // The name is saved as the connection's, so it carries no state that changes (paused).
    name: a.name || `Choozle account ${a.id}`,
    // Choozle reports in UTC (its help center: "reporting is displayed in UTC").
    timeZone: null,
    currency: CURRENCY,
  };
}

/** The profile's accounts as Choozle sends them, each read or not. */
async function rawAccounts(ctx: CallContext, token: string): Promise<unknown[]> {
  const body = accountsBody.safeParse(await choozleGet(ctx, token, "/accounts"));
  if (!body.success) throw new PermanentError("Choozle answered /accounts in an unknown shape");
  return body.data.accounts;
}

/** The profile's accounts. One Choozle sends without a usable id is left out, not fatal. */
async function readAccounts(ctx: CallContext, token: string): Promise<Account[]> {
  return (await rawAccounts(ctx, token)).flatMap((a) => {
    const parsed = account.safeParse(a);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * The configured account, or AccessDeniedError when the login can't see it. Read before every
 * report: the API's answer for an account the login can't reach isn't documented, and an empty
 * window read as whole is one the load deletes stored rows against.
 */
async function theAccount(ctx: CallContext, token: string, id: string): Promise<Account> {
  for (const raw of await rawAccounts(ctx, token)) {
    const listed = raw && typeof raw === "object" && "id" in raw ? String(raw.id) : null;
    if (listed !== id) continue;
    const parsed = account.safeParse(raw);
    // Listed, but in a shape that changed: Choozle's API, not the login's access.
    if (!parsed.success)
      throw new PermanentError(`Choozle listed account ${id} in an unknown shape`);
    return parsed.data;
  }
  throw new AccessDeniedError(`This Choozle login can't see account ${id}`);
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

/**
 * Every ad-group-day report row in a window. Every campaign is asked for, archived ones included:
 * a window that left out one archived since would read as its rows disappearing.
 */
export async function readReports(
  ctx: CallContext,
  token: string,
  accountId: string,
  window: DateWindow,
): Promise<ReportRow[]> {
  const out: ReportRow[] = [];
  for (const span of spans(window)) {
    const body = await choozleGet(ctx, token, "/reports", {
      account_id: accountId,
      date_start: span.from,
      date_end: span.to,
      campaign_status: "all",
    });
    // An array is the only answer that holds rows. Anything else (an error object with a 200)
    // fails: read as no rows, the load would delete the window.
    if (!Array.isArray(body)) {
      throw new PermanentError("Choozle answered a report with something other than a list");
    }
    for (const raw of body) {
      const parsed = reportRow.safeParse(raw);
      // The same answer comes back on a retry: fail at once.
      if (!parsed.success)
        throw new PermanentError("Choozle sent a report row in an unknown shape");
      const row = parsed.data;
      // A row for another account would be stored under this one.
      if (row.account_id !== undefined && row.account_id !== accountId) {
        throw new PermanentError(
          `Choozle returned a row for account ${row.account_id} when asked for ${accountId}`,
        );
      }
      const day = row.date.slice(0, 10);
      if (day < span.from || day > span.to) {
        throw new PermanentError(`Choozle returned ${day} for ${span.from} to ${span.to}`);
      }
      out.push(row);
    }
  }
  return out;
}

/**
 * Each run's report reads, by window. The runner hands every stream of one connection's sync the
 * same context, so its streams share one read of each window (ADR 0035: the ad groups cost no
 * request), and nothing outlives the run or reaches another connection. A failed read is
 * forgotten, so a retry reads again.
 */
const reads = new WeakMap<object, Map<string, Promise<ReportRow[]>>>();

/** Reads a window and shapes it; a value Choozle sent that can't be read fails without retrying. */
async function windowRows<Row>(
  ctx: CallContext & { config: Config; loginId: string },
  window: DateWindow,
  shape: (rows: ReportRow[]) => Row[],
): Promise<Row[]> {
  let mine = reads.get(ctx);
  if (mine === undefined) {
    mine = new Map();
    reads.set(ctx, mine);
  }
  // The login too: a run that moves to another login reads again as that login.
  const key = JSON.stringify([ctx.loginId, ctx.config.accountId, window.from, window.to]);
  let pending = mine.get(key);
  if (pending === undefined) {
    pending = (async () => {
      const token = await signIn(ctx);
      await theAccount(ctx, token, ctx.config.accountId);
      return readReports(ctx, token, ctx.config.accountId, window);
    })();
    mine.set(key, pending);
    pending.catch(() => mine?.delete(key));
  }
  const rows = await pending;
  try {
    return shape(rows);
  } catch (error) {
    throw new PermanentError(error instanceof Error ? error.message : String(error));
  }
}

export const connector = defineConnector<Config, Credentials>({
  id: "choozle",
  name: "Choozle",
  sdkVersion: 1,
  api: {
    // The Outbound Reporting API has had one version since 2015 and announces no retirement.
    version: "1.0.0",
    sunsetsOn: null,
    docsUrl: "https://app.choozle.com/apidoc/",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 2 },

  // The API profile's email names the login, so pasting a new key for it updates that login.
  async identityKey(ctx) {
    await signIn(ctx);
    return ctx.credentials.email.trim().toLowerCase();
  },

  async listAccounts(ctx) {
    return (await readAccounts(ctx, await signIn(ctx))).map(info);
  },

  async describeAccount(ctx) {
    return info(await theAccount(ctx, await signIn(ctx), ctx.config.accountId));
  },

  async check(ctx) {
    try {
      await theAccount(ctx, await signIn(ctx), ctx.config.accountId);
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
    defineStream<Config, Credentials, CampaignReportRow>({
      name: "campaign_report_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignReportRow,
      key: ["campaignId"],
      measures: ["impressions", "clicks", "spend", "impressionsBidOn"],
      async read(ctx, { window }) {
        const rows = await windowRows(ctx, window, toCampaignReportRows);
        ctx.log("choozle campaign report read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const rows = await windowRows(ctx, window, toCampaignActionsRows);
        ctx.log("choozle campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupReportRow>({
      name: "ad_group_report_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      cutOf: "campaign_report_daily",
      rowSchema: adGroupReportRow,
      key: ["campaignId", "adGroupId"],
      measures: ["impressions", "clicks", "spend"],
      async read(ctx, { window }) {
        let unfiled = 0;
        const rows = await windowRows(ctx, window, (report) => {
          unfiled = withoutAdGroup(report);
          return toAdGroupReportRows(report);
        });
        ctx.log("choozle ad groups read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupActionsRow>({
      name: "ad_group_actions_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      cutOf: "campaign_actions_daily",
      rowSchema: adGroupActionsRow,
      key: ["campaignId", "adGroupId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        let unfiled = 0;
        const rows = await windowRows(ctx, window, (report) => {
          unfiled = withoutAdGroup(report);
          return toAdGroupActionsRows(report);
        });
        ctx.log("choozle ad group actions read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
  ],
});
