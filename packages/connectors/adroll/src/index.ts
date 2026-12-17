// The AdRoll connector: retargeting and display campaigns, and the conversions they drove, per day
// and campaign, from AdRoll's GraphQL reporting API, for one advertisable. Days are UTC days, and
// amounts are in the advertisable's own currency.

import {
  AccessDeniedError,
  type AccountInfo,
  type DateWindow,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  type CallContext,
  type Credentials,
  credentialsSchema,
  refreshAccessToken,
} from "./client.ts";
import {
  type AdvertisableDetail,
  type AdvertisableSummary,
  advertisableByEid,
  type DayRecord,
  listAdvertisables,
  readMetrics,
} from "./report.ts";
import {
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  DELIVERY_MEASURES,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";

export {
  adrollError,
  AUTHORIZE_URL,
  errorMessage,
  REPORTING_URL,
  refreshAccessToken,
  SCOPE,
  TOKEN_URL,
  tokenForm,
} from "./client.ts";
export {
  ADVERTISABLE_QUERY,
  dayRecords,
  FOR_USER_QUERY,
  MAX_DAYS_PER_REQUEST,
  METRICS_QUERY,
  metricsVariables,
  spans,
} from "./report.ts";
export {
  ACTION_METRICS,
  decimalCount,
  exactAmount,
  toCampaignActionsRows,
  toCampaignReportRow,
  wholeCount,
} from "./rows.ts";
export type { CampaignActionsRow, CampaignReportRow, Credentials };

export const configSchema = z.object({
  /** The advertisable's EID, as AdRoll's URLs and settings show it. */
  advertisableId: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z.string().regex(/^[A-Za-z0-9]{1,64}$/, "an advertisable EID such as ABCDEFGHIJ1234567890"),
    ),
});
export type Config = z.infer<typeof configSchema>;

/**
 * AdRoll credits a conversion for up to 30 days after a click by default, and settles delivery
 * within hours, so the last 30 days are re-read every run.
 */
const RESTATEMENT_DAYS = 30;

function info(a: AdvertisableSummary): AccountInfo {
  return {
    id: a.eid,
    name: a.name?.trim() || `AdRoll advertisable ${a.eid}`,
    // AdRoll reports UTC days, whatever zone the advertisable's account shows.
    timeZone: "UTC",
    currency: a.currency ?? null,
  };
}

/** The configured advertisable, or AccessDeniedError when the person can't reach it. */
async function describe(ctx: CallContext, eid: string): Promise<AdvertisableDetail> {
  const found = await advertisableByEid(ctx, eid);
  if (!found) throw new AccessDeniedError(`AdRoll advertisable ${eid} isn't reachable`);
  return found;
}

/** The advertisable's currency, campaigns and their days over the window. */
async function readDays(
  ctx: CallContext & { config: Config },
  window: DateWindow,
): Promise<{ records: DayRecord[]; names: Map<string, string | null>; currency: string }> {
  const found = await describe(ctx, ctx.config.advertisableId);
  if (!found.currency) {
    throw new PermanentError(`AdRoll advertisable ${found.eid} has no currency`);
  }
  const campaigns = found.campaigns ?? [];
  const names = new Map(campaigns.map((c) => [c.eid, c.name ?? null]));
  const ids = campaigns.map((c) => c.eid);
  const records = ids.length === 0 ? [] : await readMetrics(ctx, ids, window, found.currency);
  return { records, names, currency: found.currency };
}

export const connector = defineConnector<Config, Credentials>({
  id: "adroll",
  name: "AdRoll",
  sdkVersion: 1,
  api: {
    version: "reporting-v1",
    sunsetsOn: null,
    docsUrl: "https://apidocs.nextroll.com/graphql-reporting-api/overview.html",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 2 },
  refresh: (ctx) => refreshAccessToken(ctx),

  async listAccounts(ctx) {
    return (await listAdvertisables(ctx)).map(info);
  },

  async describeAccount(ctx) {
    return info(await describe(ctx, ctx.config.advertisableId));
  },

  async check(ctx) {
    try {
      await describe(ctx, ctx.config.advertisableId);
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
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const { records, names, currency } = await readDays(ctx, window);
        const rows = records.map((r) => toCampaignReportRow(r, names.get(r.campaignId), currency));
        ctx.log("adroll campaign report read", { window, rows: rows.length });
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
        const { records, currency } = await readDays(ctx, window);
        const rows = records.flatMap((r) => toCampaignActionsRows(r, currency));
        ctx.log("adroll campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
