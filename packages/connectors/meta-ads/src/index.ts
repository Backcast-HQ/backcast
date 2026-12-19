// The Meta Ads connector: campaign insights and the actions they drove, per day, in the ad
// account's own time zone and currency, read from the Marketing API's Insights edge.

import {
  AccessDeniedError,
  type ConnectorContext,
  defineConnector,
  defineStream,
  PermanentError,
  RateLimitedError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type Credentials,
  credentialsSchema,
  graph,
  graphPages,
  UsageGuard,
} from "./client.ts";
import {
  AD_NODE_FIELDS,
  type AdActionsRow,
  adActionsRow,
  type AdRow,
  adRow,
  type AdSetRow,
  adSetRow,
  type CampaignRow,
  campaignRow,
  type Creative,
  DELIVERY_MEASURES,
  type DeviceActionsRow,
  deviceActionsRow,
  type DeviceRow,
  deviceRow,
  toAdActionsRows,
  toAdRow,
  toAdSetRow,
  toCampaignRow,
  toCreative,
  toDeviceActionsRows,
  toDeviceRows,
  VIDEO_FIELDS,
} from "./detail.ts";
import { readInsights } from "./insights.ts";
import { type ReachPeriod, type ReachRow, reachParams, reachRow, toReachRow } from "./reach.ts";
import {
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignInsightsRow,
  toCampaignActionsRows,
} from "./rows.ts";

// The Graph client, for the organic Facebook Page and Instagram connectors, which sign in with the
// same Meta app and login (ADR 0046).
export {
  API_VERSION,
  credentialsSchema,
  graph,
  graphPages,
  metaError,
  readUsage,
  UsageGuard,
  type CallContext,
} from "./client.ts";
export { PAGE_SIZES, readInsights } from "./insights.ts";
export { toCampaignActionsRows, toCampaignInsightsRow } from "./rows.ts";
export {
  addDecimal,
  deviceOf,
  landingPage,
  toAdActionsRows,
  toAdRow,
  toAdSetRow,
  toCampaignRow,
  toCreative,
  toDeviceActionsRows,
  toDeviceRows,
} from "./detail.ts";
export type {
  AdActionsRow,
  AdRow,
  AdSetRow,
  CampaignActionsRow,
  CampaignInsightsRow,
  CampaignRow,
  Credentials,
  DeviceActionsRow,
  DeviceRow,
  ReachRow,
};
export { reachParams, toReachRow } from "./reach.ts";
import {
  activityParams,
  changeEventRow,
  type ChangeEventRow,
  settingsRow,
  type SettingsRow,
  toChangeEventRows,
  toSettingsRow,
} from "./changes.ts";
export {
  activityParams,
  budgetAmount,
  dayStartSeconds,
  toChangeEventRows,
  toSettingsRow,
  type ChangeEventRow,
  type SettingsRow,
} from "./changes.ts";

export const configSchema = z.object({
  /** The ad account, as Meta's `act_` id. */
  adAccountId: z.string().regex(/^act_\d+$/, "an ad account id such as act_1234567890"),
});
export type Config = z.infer<typeof configSchema>;

const account = z.object({
  account_id: z.string(),
  name: z.string().optional(),
  currency: z.string().optional(),
  timezone_name: z.string().optional(),
  business: z.object({ id: z.string() }).optional(),
});

const ACCOUNT_FIELDS = "account_id,name,currency,timezone_name,business{id}";

/**
 * Meta keeps attributing conversions to past days for up to 28 days (its longest click window),
 * so the whole 28 days are re-read once a day and the last 3 on every other run.
 */
const RESTATEMENT_DAYS = 28;
const QUICK_DAYS = 3;

/**
 * Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 28 days, so it
 * is revised as the totals are at four Insights calls a day per stream.
 */
const DETAIL_EVERY_HOURS = 6;

/** Ads whose creatives one `ads` edge call reads. */
const ADS_PER_CALL = 50;

const ACTION_FIELDS = "actions,action_values,conversions,conversion_values";

/**
 * Reach once a day (ADR 0035), over a window the SDK starts on a period's first day: 14 days is
 * the current and previous week, 62 the current and previous month, so the period that just closed
 * is restated once more and the current one holds reach to date.
 */
const REACH_EVERY_HOURS = 24;
const REACH_WINDOW_DAYS: Record<ReachPeriod, number> = { week: 14, month: 62 };

function reachStream(period: ReachPeriod) {
  return defineStream<Config, Credentials, ReachRow>({
    name: period === "week" ? "reach_weekly" : "reach_monthly",
    grain: period,
    timeZone: "account",
    restatementWindowDays: REACH_WINDOW_DAYS[period],
    everyHours: REACH_EVERY_HOURS,
    rowSchema: reachRow,
    key: ["campaignId"],
    measures: ["reach", "impressions"],
    async read(ctx, { window }) {
      const rows: ReachRow[] = [];
      for (const level of ["campaign", "account"] as const) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          reachParams(level, period, window),
        );
        for (const record of records) {
          const row = toReachRow(record, level, period);
          if (row) rows.push(row);
        }
      }
      ctx.log("meta reach read", { period, window, rows: rows.length });
      return { rows, cursor: null };
    },
  });
}

function insightParams(
  fields: string,
  window: { from: string; to: string },
  level: "campaign" | "adset" | "ad" = "campaign",
  breakdowns?: string,
) {
  return {
    level,
    fields,
    // One row per day; without it Meta folds the window into one row.
    time_increment: "1",
    time_range: JSON.stringify({ since: window.from, until: window.to }),
    // Count conversions under each ad set's own attribution setting, as Ads Manager does.
    use_unified_attribution_setting: "true",
    ...(breakdowns ? { breakdowns } : {}),
  };
}

type Ctx = ConnectorContext<Config, Credentials>;

/**
 * One Insights report over the configured ad account. `asyncWhenEmpty` is for the device
 * breakdown, which Meta may answer with nothing on a synchronous read for an account that hasn't
 * opted in (since August 2026), though an async job has the data: an empty answer would otherwise
 * delete the window's stored rows.
 */
function insights(
  ctx: Ctx,
  params: Record<string, string>,
  asyncWhenEmpty = false,
): Promise<unknown[]> {
  const account = ctx.config.adAccountId;
  return readInsights(ctx, new UsageGuard(account), account, params, undefined, {
    asyncWhenEmpty,
  });
}

/**
 * The creatives of the ads that delivered, looked up by id, 50 a call. Meta refuses the whole
 * call when one id is gone or unreadable, so a refused batch is split in half until the ad it
 * can't read is alone, and that ad just has no format or landing page. Only a throttle or an
 * outage fails the read: a side lookup never moves the sync to another login.
 */
async function creatives(ctx: Ctx, adIds: readonly string[]): Promise<Map<string, Creative>> {
  const out = new Map<string, Creative>();
  const guard = new UsageGuard(ctx.config.adAccountId);
  const queue: string[][] = [];
  for (let i = 0; i < adIds.length; i += ADS_PER_CALL) queue.push(adIds.slice(i, i + ADS_PER_CALL));
  let skipped = 0;
  let unread = 0;
  while (queue.length > 0) {
    const batch = queue.shift() as string[];
    let body: unknown;
    try {
      body = await graph(ctx, guard, "", { ids: batch.join(","), fields: AD_NODE_FIELDS });
    } catch (error) {
      if (error instanceof RateLimitedError || error instanceof TransientError) throw error;
      if (ctx.signal.aborted) throw error;
      if (batch.length === 1) {
        skipped += 1;
      } else {
        const half = Math.ceil(batch.length / 2);
        queue.unshift(batch.slice(0, half), batch.slice(half));
      }
      continue;
    }
    const nodes = z.record(z.string(), z.unknown()).safeParse(body);
    for (const node of nodes.success ? Object.values(nodes.data) : []) {
      const id = z.object({ id: z.string() }).safeParse(node);
      const creative = toCreative(node);
      if (id.success && creative) out.set(id.data.id, creative);
      else unread += 1;
    }
  }
  if (skipped > 0 || unread > 0) ctx.log("meta ad creatives not read", { skipped, unread });
  return out;
}

/** A refusal no retry fixes, for want of a permission on this account or app. */
function refusedForPermission(error: unknown): boolean {
  return (
    error instanceof AccessDeniedError ||
    (error instanceof PermanentError && / code 10[:/]/.test(error.message))
  );
}

function info(a: z.infer<typeof account>) {
  return {
    id: `act_${a.account_id}`,
    name: a.name || `Meta ad account ${a.account_id}`,
    timeZone: a.timezone_name || null,
    currency: a.currency || null,
    ...(a.business ? { parentId: a.business.id } : {}),
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "meta-ads",
  name: "Meta Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Meta hasn't announced v26.0's end yet; it lists each version's date as it sets it.
    sunsetsOn: null,
    docsUrl: "https://developers.facebook.com/docs/graph-api/changelog/versions",
  },
  configSchema,
  credentialsSchema,
  // Meta's budgets are the app's and each ad account's, shared by every connection.
  rateLimit: { concurrency: 2, sharedBy: "app" },

  async identityKey(ctx) {
    const me = z
      .object({ id: z.string().min(1) })
      .parse(await graph(ctx, new UsageGuard(null), "me", { fields: "id" }));
    return me.id;
  },

  async listAccounts(ctx) {
    const items = await graphPages(ctx, new UsageGuard(null), "me/adaccounts", {
      fields: ACCOUNT_FIELDS,
      limit: "200",
    });
    return items.map((item) => info(account.parse(item)));
  },

  async describeAccount(ctx) {
    const a = account.parse(
      await graph(ctx, new UsageGuard(ctx.config.adAccountId), ctx.config.adAccountId, {
        fields: ACCOUNT_FIELDS,
      }),
    );
    return info(a);
  },

  async check(ctx) {
    try {
      await graph(ctx, new UsageGuard(ctx.config.adAccountId), ctx.config.adAccountId, {
        fields: "account_id",
      });
      return { ok: true };
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof PermanentError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    // The ad account's activity log (ADR 0053), each activity its own group, so a read finding
    // none deletes nothing. A refusal for want of a permission lands nothing, keeps what to grant
    // in the cursor, and the settings snapshot below is compared instead.
    defineStream<Config, Credentials, ChangeEventRow>({
      name: "change_events",
      grain: "record",
      timeZone: "account",
      timestampColumn: "changedAt",
      restateBy: "eventId",
      restatementWindowDays: 7,
      backfillDays: 90,
      everyHours: DETAIL_EVERY_HOURS,
      rowSchema: changeEventRow,
      key: ["eventId"],
      async read(ctx, { window }) {
        let items: unknown[];
        try {
          items = await graphPages(
            ctx,
            new UsageGuard(ctx.config.adAccountId),
            `${ctx.config.adAccountId}/activities`,
            activityParams(window, ctx.accountTimeZone),
          );
        } catch (error) {
          if (refusedForPermission(error)) {
            ctx.log("meta activities not readable", { window });
            return { rows: [], cursor: JSON.stringify({ denied: ["ads_read"] }) };
          }
          throw error;
        }
        const rows = toChangeEventRows(items, ctx.accountTimeZone).filter(
          (r) => r.date >= window.from && r.date <= window.to,
        );
        ctx.log("meta activities read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // Each campaign's and ad set's status, daily budget and bid strategy today (ADR 0053).
    defineStream<Config, Credentials, SettingsRow>({
      name: "settings_snapshot",
      grain: "snapshot",
      timeZone: "account",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      everyHours: DETAIL_EVERY_HOURS,
      rowSchema: settingsRow,
      key: ["level", "objectId"],
      async read(ctx, { window }) {
        const guard = new UsageGuard(ctx.config.adAccountId);
        const { currency } = z
          .object({ currency: z.string().regex(/^[A-Z]{3}$/) })
          .parse(await graph(ctx, guard, ctx.config.adAccountId, { fields: "currency" }));
        const params = { fields: "id,status,daily_budget,bid_strategy", limit: "500" };
        const campaigns = await graphPages(
          ctx,
          guard,
          `${ctx.config.adAccountId}/campaigns`,
          params,
        );
        const adSets = await graphPages(ctx, guard, `${ctx.config.adAccountId}/adsets`, {
          ...params,
          fields: `campaign_id,${params.fields}`,
        });
        const rows = [
          ...campaigns.map((c) => toSettingsRow(c, "campaign", window.to, currency)),
          ...adSets.map((a) => toSettingsRow(a, "ad_group", window.to, currency)),
        ].filter((r) => r !== null);
        ctx.log("meta settings read", { campaigns: campaigns.length, adSets: adSets.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignRow,
      key: ["campaignId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          insightParams(
            [
              "campaign_id,campaign_name,objective,impressions,clicks,spend,account_currency",
              ...VIDEO_FIELDS,
            ].join(","),
            window,
          ),
        );
        const rows = records.map(toCampaignRow);
        ctx.log("meta campaign insights read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const records = await readInsights(
          ctx,
          new UsageGuard(ctx.config.adAccountId),
          ctx.config.adAccountId,
          insightParams(
            "campaign_id,actions,action_values,conversions,conversion_values,account_currency",
            window,
          ),
        );
        const rows = records.flatMap(toCampaignActionsRows);
        ctx.log("meta campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdSetRow>({
      name: "ad_set_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: adSetRow,
      key: ["campaignId", "adSetId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const fields = [
          "campaign_id,adset_id,adset_name,impressions,clicks,spend,account_currency",
          ...VIDEO_FIELDS,
        ].join(",");
        const rows = (await insights(ctx, insightParams(fields, window, "adset"))).map(toAdSetRow);
        ctx.log("meta ad sets read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdRow>({
      name: "ad_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: adRow,
      key: ["campaignId", "adSetId", "adId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const fields = [
          "campaign_id,adset_id,ad_id,ad_name,impressions,clicks,spend,account_currency",
          ...VIDEO_FIELDS,
        ].join(",");
        const records = await insights(ctx, insightParams(fields, window, "ad"));
        const ids = [
          ...new Set(records.map((r) => z.object({ ad_id: z.string().min(1) }).parse(r).ad_id)),
        ];
        const found = await creatives(ctx, ids);
        const rows = records.map((r) => toAdRow(r, found));
        ctx.log("meta ads read", { window, rows: rows.length, creatives: found.size });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, DeviceRow>({
      name: "device_insights_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_insights_daily",
      rowSchema: deviceRow,
      key: ["campaignId", "device"],
      measures: ["impressions", "clicks", "spend", "videoViews"],
      async read(ctx, { window }) {
        const params = insightParams(
          "campaign_id,impressions,clicks,spend,actions,account_currency",
          window,
          "campaign",
          "impression_device",
        );
        const rows = toDeviceRows(await insights(ctx, params, true));
        ctx.log("meta devices read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdActionsRow>({
      name: "ad_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: adActionsRow,
      key: ["campaignId", "adSetId", "adId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const params = insightParams(
          `campaign_id,adset_id,ad_id,${ACTION_FIELDS},account_currency`,
          window,
          "ad",
        );
        const rows = (await insights(ctx, params)).flatMap(toAdActionsRows);
        ctx.log("meta ad actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, DeviceActionsRow>({
      name: "device_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: deviceActionsRow,
      key: ["campaignId", "device", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const params = insightParams(
          `campaign_id,${ACTION_FIELDS},account_currency`,
          window,
          "campaign",
          "impression_device",
        );
        const rows = toDeviceActionsRows(await insights(ctx, params, true));
        ctx.log("meta device actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    reachStream("week"),
    reachStream("month"),
  ],
});
