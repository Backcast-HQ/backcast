// Klaviyo through its Reporting API: flows by day, campaigns on their send day.
import {
  AccessDeniedError,
  addDays,
  dayIn,
  decimalString,
  defineConnector,
  defineStream,
  PermanentError,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API,
  klaviyoCredentials,
  klaviyoJson,
  klaviyoPages,
  refreshKlaviyo,
  REVISION,
  type KlaviyoCredentials,
} from "./api.ts";
import {
  mapCampaignValues,
  mapFlowSeries,
  seriesResponse,
  STATISTICS,
  timeframe,
  valuesResponse,
  type Measures,
} from "./reports.ts";

export { classifyKlaviyoError, refreshKlaviyo, TOKEN_URL } from "./api.ts";
export {
  addDecimal,
  channelOf,
  mapCampaignValues,
  mapFlowSeries,
  numberToDecimal,
  timeframe,
} from "./reports.ts";

const config = z.object({
  /** The Klaviyo account id the key belongs to. */
  accountId: z.string().min(1),
  /** The conversion metric reports count. Default: the account's "Placed Order" metric. */
  conversionMetricId: z.string().min(1).optional(),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, KlaviyoCredentials>;

const count = z.int().nonnegative();
const id = z.string().min(1).max(100);
const measures = {
  date: z.iso.date(),
  sendChannel: z.string().regex(/^[a-z][a-z_]{0,40}$/),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  conversionMetricId: id,
  conversions: count,
  conversionValue: decimalString.refine((v) => !v.startsWith("-"), "is negative"),
  currency: z.string().regex(/^[A-Z]{3}$/),
};
const MEASURES = [
  "recipients",
  "delivered",
  "bounced",
  "opens",
  "clicks",
  "unsubscribes",
  "conversions",
  "conversionValue",
] as const;

const campaignRow = z.object({ ...measures, campaignId: id, campaignName: z.string() });
type CampaignRow = z.infer<typeof campaignRow>;
const flowRow = z.object({ ...measures, flowId: id, flowName: z.string() });
type FlowRow = z.infer<typeof flowRow>;

const account = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        attributes: z.object({
          contact_information: z.object({ organization_name: z.string().nullish() }).optional(),
          timezone: z.string().optional(),
          preferred_currency: z.string().optional(),
        }),
      }),
    )
    .min(1),
});

async function theAccount(ctx: Pick<Ctx, "credentials" | "http" | "signal">): Promise<AccountInfo> {
  const body = account.parse(await klaviyoJson(ctx, `${API}/accounts/`, "Klaviyo account"));
  const [a] = body.data;
  if (!a) throw new PermanentError("Klaviyo returned no account for the key");
  return {
    id: a.id,
    name: a.attributes.contact_information?.organization_name || a.id,
    timeZone: a.attributes.timezone ?? null,
    currency: a.attributes.preferred_currency ?? null,
  };
}

/** The account, after checking the key belongs to the configured one. */
async function configuredAccount(ctx: Ctx): Promise<AccountInfo & { currency: string }> {
  const a = await theAccount(ctx);
  if (a.id !== ctx.config.accountId) {
    throw new AccessDeniedError(
      `this Klaviyo key belongs to account ${a.id}, not ${ctx.config.accountId}`,
    );
  }
  if (!a.currency) throw new PermanentError("Klaviyo account has no currency");
  return { ...a, currency: a.currency };
}

/** One of the account's metrics, as a person picks the conversion metric from them. */
export interface KlaviyoMetric {
  id: string;
  /** As Klaviyo names it: data, never markup or instructions. */
  name: string;
  /** Where it comes from (Shopify, Klaviyo, an API), when Klaviyo says. */
  source: string | null;
}

const metricAttributes = z.object({
  name: z.string().catch(""),
  integration: z.object({ name: z.string() }).nullish().catch(null),
});

/**
 * Every metric the key's account has, by name, for a person to pick the one reports count as a
 * conversion. Reaches the account through its key alone, as `listAccounts` does.
 */
export async function listKlaviyoMetrics(
  ctx: Pick<ConnectorContext<unknown, KlaviyoCredentials>, "credentials" | "http" | "signal">,
): Promise<KlaviyoMetric[]> {
  const metrics = await klaviyoPages(ctx, `${API}/metrics/`, "Klaviyo metrics");
  return metrics
    .map((m) => {
      const a = metricAttributes.parse(m.attributes);
      return { id: m.id, name: a.name || m.id, source: a.integration?.name ?? null };
    })
    .sort((x, y) => x.name.localeCompare(y.name, "en") || x.id.localeCompare(y.id));
}

/** The metric reports count by default: the account's "Placed Order", if it has one. */
export function defaultConversionMetric(metrics: readonly KlaviyoMetric[]): KlaviyoMetric | null {
  return metrics.find((m) => m.name.toLowerCase() === "placed order") ?? null;
}

/** Reports require a conversion metric even when no conversion statistic is asked for. */
async function conversionMetric(ctx: Ctx): Promise<string> {
  if (ctx.config.conversionMetricId) return ctx.config.conversionMetricId;
  const placedOrder = defaultConversionMetric(await listKlaviyoMetrics(ctx));
  if (!placedOrder) {
    throw new PermanentError(
      'Klaviyo has no "Placed Order" metric: choose the conversion metric in the connection\'s settings',
    );
  }
  return placedOrder.id;
}

function measuresOf(m: Measures, conversionMetricId: string, currency: string) {
  return { ...m, conversionMetricId, currency };
}

const CHANNELS = ["email", "sms", "mobile_push"] as const;
/** Campaign ids per values request; the filter lists them literally. */
const CAMPAIGN_BATCH = 100;
/** The values report allows two requests a minute, so batches are spaced this far apart. */
export const BATCH_PAUSE_MS = 31_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * The account's sent campaigns that may have gone out in the window. Klaviyo lists archived
 * campaigns only when asked, and a campaign archived after it went out still has its sends. A
 * campaign's last update is at or after its send, so `updated_at` narrows the list on the server;
 * the send day is checked here.
 */
function campaignListUrls(window: DateWindow): string[] {
  const since = `${addDays(window.from, -1)}T00:00:00Z`;
  return CHANNELS.flatMap((channel) =>
    [false, true].map((archived) => {
      const filter =
        `and(equals(messages.channel,"${channel}"),equals(status,"Sent"),` +
        `equals(archived,${archived}),greater-or-equal(updated_at,${since}))`;
      return `${API}/campaigns/?filter=${encodeURIComponent(filter)}`;
    }),
  );
}

async function readCampaigns(ctx: Ctx, window: DateWindow): Promise<CampaignRow[]> {
  const { currency } = await configuredAccount(ctx);
  const zone = ctx.accountTimeZone;
  // The values report has only ids and totals; the send day and name come from the campaigns.
  const sent = new Map<string, { date: string; name: string }>();
  for (const url of campaignListUrls(window)) {
    for (const c of await klaviyoPages(ctx, url, "Klaviyo campaigns")) {
      const sendTime = c.attributes.send_time;
      if (typeof sendTime !== "string") continue;
      const date = dayIn(sendTime, zone);
      if (date < window.from || date > window.to) continue;
      sent.set(c.id, {
        date,
        name: typeof c.attributes.name === "string" ? c.attributes.name : "",
      });
    }
  }
  if (sent.size === 0) return [];

  const metricId = await conversionMetric(ctx);
  const ids = [...sent.keys()];
  const rows: CampaignRow[] = [];
  for (let i = 0; i < ids.length; i += CAMPAIGN_BATCH) {
    if (i > 0) await pause(BATCH_PAUSE_MS, ctx.signal);
    const batch = ids.slice(i, i + CAMPAIGN_BATCH);
    const body = valuesResponse.parse(
      await klaviyoJson(ctx, `${API}/campaign-values-reports/`, "Klaviyo campaign values", {
        data: {
          type: "campaign-values-report",
          attributes: {
            statistics: STATISTICS,
            // From the window's first day for up to a year: a campaign's opens and orders keep
            // coming after the window ends, and a backfilled window is never read again.
            timeframe: timeframe({ from: window.from, to: addDays(window.from, 364) }, zone),
            conversion_metric_id: metricId,
            filter: `contains-any(campaign_id,[${batch.map((b) => `"${b}"`).join(",")}])`,
            // Klaviyo requires the message grouping; the mapping sums messages back up.
            group_by: ["campaign_id", "campaign_message_id", "send_channel"],
          },
        },
      }),
    );
    for (const t of mapCampaignValues(body)) {
      const campaign = sent.get(t.campaignId);
      if (!campaign) continue;
      const { campaignId, sendChannel, ...m } = t;
      rows.push({
        date: campaign.date,
        campaignId,
        campaignName: campaign.name,
        sendChannel,
        ...measuresOf(m, metricId, currency),
      });
    }
  }
  return rows;
}

async function readFlows(ctx: Ctx, window: DateWindow): Promise<FlowRow[]> {
  const { currency } = await configuredAccount(ctx);
  const metricId = await conversionMetric(ctx);
  const body = seriesResponse.parse(
    await klaviyoJson(ctx, `${API}/flow-series-reports/`, "Klaviyo flow series", {
      data: {
        type: "flow-series-report",
        attributes: {
          statistics: STATISTICS,
          timeframe: timeframe(window, ctx.accountTimeZone),
          interval: "daily",
          conversion_metric_id: metricId,
          group_by: ["flow_id", "flow_message_id", "send_channel"],
        },
      },
    }),
  );
  const totals = mapFlowSeries(body, window, ctx.accountTimeZone);
  if (totals.length === 0) return [];
  const names = new Map<string, string>();
  // Archived flows keep their history and are listed only when asked for.
  const archived = `${API}/flows/?filter=${encodeURIComponent("equals(archived,true)")}`;
  for (const url of [`${API}/flows/`, archived]) {
    for (const f of await klaviyoPages(ctx, url, "Klaviyo flows")) {
      if (typeof f.attributes.name === "string") names.set(f.id, f.attributes.name);
    }
  }
  return totals.map(({ date, flowId, sendChannel, ...m }) => ({
    date,
    flowId,
    // A deleted flow keeps its history but no longer has a name.
    flowName: names.get(flowId) ?? "",
    sendChannel,
    ...measuresOf(m, metricId, currency),
  }));
}

export const connector = defineConnector<Config, KlaviyoCredentials>({
  id: "klaviyo",
  name: "Klaviyo",
  sdkVersion: 1,
  api: {
    version: REVISION,
    sunsetsOn: "2027-10-15",
    docsUrl: "https://developers.klaviyo.com/en/docs/api_versioning_and_deprecation_policy",
  },
  configSchema: config,
  credentialsSchema: klaviyoCredentials,
  // A private API key never expires; an OAuth app's access token lasts an hour.
  refresh: (ctx) => refreshKlaviyo(ctx),
  // The reporting endpoints allow one request a second, two a minute and 225 a day per account.
  rateLimit: { concurrency: 1, sharedBy: "account" },

  async check(ctx) {
    await configuredAccount(ctx);
    return { ok: true };
  },

  describeAccount: (ctx) => theAccount(ctx),

  // A key, or an app's install, reaches exactly one account.
  listAccounts: async (ctx) => [await theAccount(ctx)],

  streams: [
    defineStream<Config, KlaviyoCredentials, CampaignRow>({
      name: "campaign_performance_daily",
      grain: "day",
      timeZone: "account",
      // Opens, clicks and orders keep landing on a campaign's send day for weeks after it goes
      // out (measured at 60 days before they settle).
      restatementWindowDays: 60,
      rowSchema: campaignRow,
      measures: MEASURES,
      key: ["campaignId", "sendChannel"],
      read: async (ctx, { window }) => ({ rows: await readCampaigns(ctx, window), cursor: null }),
    }),
    defineStream<Config, KlaviyoCredentials, FlowRow>({
      name: "flow_performance_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 60,
      rowSchema: flowRow,
      measures: MEASURES,
      key: ["flowId", "sendChannel"],
      read: async (ctx, { window }) => ({ rows: await readFlows(ctx, window), cursor: null }),
    }),
  ],
});
