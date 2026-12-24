// Mailchimp (ADR 0026, amended at build): each email campaign that has sent, on the brand day it
// was sent, with its report's lifetime counts, restated for 60 days, as HubSpot's marketing emails
// are. Mailchimp reports a campaign only as lifetime totals (its timeseries covers the first 24
// hours, by the hour), so a campaign's counts all land on its send day; nothing is split across
// the days people opened it. Automations and customer journeys aren't read: their API gives
// lifetime totals over months of sends with no day to put them on. Counts only: no recipient,
// email address or activity record is read.
import {
  dayIn,
  defineConnector,
  defineStream,
  PermanentError,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  connectedAccount,
  getAccount,
  listReports,
  listStores,
  mailchimpCredentials,
  probeReports,
  type AccountDetails,
  type CampaignReport,
  type MailchimpCredentials,
} from "./api.ts";

export {
  apiBase,
  classifyMailchimpError,
  dataCenter,
  mailchimpCredentials,
  PAGE,
  REPORT_FIELDS,
} from "./api.ts";
export type { MailchimpCredentials };

export const configSchema = z.object({
  /** The Mailchimp account the key reaches: one brand's. */
  accountId: z.string().min(1).max(100),
  /**
   * The brand's reporting currency, taken when connecting: the email tables carry a currency on
   * every row, and an account with no connected store has no currency of its own.
   */
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, MailchimpCredentials>;

const DAY_MS = 86_400_000;
const count = z.int().nonnegative();
const decimal = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

export const campaignRow = z.object({
  /** The day it was sent, in the connection's zone (the brand's). */
  date: z.iso.date(),
  campaignId: z.string().min(1).max(100),
  campaignName: z.string(),
  /** Mailchimp's `emails_sent`. */
  recipients: count,
  /** Sent less every bounce: Mailchimp's "successful deliveries", which its rates divide by. */
  delivered: count,
  /** Hard and soft bounces and syntax errors. */
  bounced: count,
  /** `opens_total` and `clicks_total`: every open and click, not unique people (ADR 0026). */
  opens: count,
  clicks: count,
  unsubscribes: count,
  /**
   * Orders Mailchimp attributes to the campaign, through a connected store, and their total spent.
   * Null together where the account has no connected store: Mailchimp can't attribute any.
   */
  conversions: count.nullable(),
  conversionValue: z.string().regex(decimal).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type CampaignRow = z.infer<typeof campaignRow>;

/**
 * Campaign types whose report is one send. RSS campaigns and automation emails send again and
 * again under one report, so their lifetime totals have no single day to land on.
 */
export const ONE_SEND_TYPES: ReadonlySet<string> = new Set([
  "regular",
  "plaintext",
  "absplit",
  "ab_split",
  "variate",
]);

/** An amount Mailchimp sends as a JSON number, as an exact decimal string at six places at most. */
export function amountOf(value: number, campaignId: string): string {
  if (!Number.isFinite(value) || value < 0 || value >= 1e14) {
    throw new PermanentError(`Mailchimp campaign ${campaignId} has ecommerce total ${value}`);
  }
  const fixed = value.toFixed(6).replace(/\.?0+$/, "");
  return fixed === "" ? "0" : fixed;
}

/**
 * The window as ISO instants, a day wider each side: a local day is up to 14 hours off its UTC
 * day. Campaigns are then placed by their day in the connection's zone.
 */
function bounds(window: DateWindow): [string, string] {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00");
  return [
    iso(Date.parse(`${window.from}T00:00:00Z`) - DAY_MS),
    iso(Date.parse(`${window.to}T00:00:00Z`) + 2 * DAY_MS),
  ];
}

const inWindow = (day: string, window: DateWindow) => day >= window.from && day <= window.to;

export function campaignRowOf(
  report: CampaignReport,
  date: string,
  ecommerce: { currency: string } | null,
  brandCurrency: string,
): CampaignRow {
  const b = report.bounces;
  const bounced = b ? b.hard_bounces + b.soft_bounces + b.syntax_errors : 0;
  const recipients = report.emails_sent;
  const e = report.ecommerce;
  const currency = ecommerce
    ? e?.currency_code || ecommerce.currency || brandCurrency
    : brandCurrency;
  return {
    date,
    campaignId: report.id,
    campaignName: report.campaign_title ?? "",
    recipients,
    delivered: Math.max(0, recipients - bounced),
    bounced,
    opens: report.opens?.opens_total ?? 0,
    clicks: report.clicks?.clicks_total ?? 0,
    unsubscribes: report.unsubscribed,
    conversions: ecommerce ? (e?.total_orders ?? 0) : null,
    conversionValue: ecommerce ? amountOf(e?.total_spent ?? 0, report.id) : null,
    currency,
  };
}

/**
 * One row per one-send campaign sent in the window, on its day, with its lifetime counts. Counts
 * keep moving for days after a send, so the 60-day window re-reads them; after it they freeze.
 */
export async function readCampaigns(ctx: Ctx, window: DateWindow): Promise<CampaignRow[]> {
  await connectedAccount(ctx, ctx.config.accountId);
  const stores = await listStores(ctx);
  const ecommerce = stores.length > 0 ? { currency: stores[0]?.currency ?? "" } : null;
  const [since, before] = bounds(window);
  const rows: CampaignRow[] = [];
  let skipped = 0;
  for (const report of await listReports(ctx, since, before)) {
    if (!ONE_SEND_TYPES.has(report.type)) {
      skipped += 1;
      continue;
    }
    const sent = report.send_time ? Date.parse(report.send_time) : NaN;
    if (!Number.isFinite(sent)) continue;
    const date = dayIn(new Date(sent).toISOString(), ctx.accountTimeZone);
    if (!inWindow(date, window)) continue;
    // A campaign that sent to no one (canceled before it began) has no row, not a row of zeros.
    if (report.emails_sent === 0) continue;
    rows.push(campaignRowOf(report, date, ecommerce, ctx.config.currency));
  }
  if (skipped > 0) ctx.log("mailchimp rss and automation reports left out", { skipped });
  return rows;
}

function accountInfo(a: AccountDetails): AccountInfo {
  return {
    id: a.account_id,
    name: a.account_name.trim() || `Mailchimp ${a.account_id}`,
    // The connection takes the brand's reporting zone, never the account's.
    timeZone: null,
    currency: null,
  };
}

export const connector = defineConnector<Config, MailchimpCredentials>({
  id: "mailchimp",
  name: "Mailchimp",
  sdkVersion: 1,
  api: {
    version: "3.0",
    sunsetsOn: null,
    docsUrl: "https://mailchimp.com/developer/release-notes/",
  },
  configSchema,
  credentialsSchema: mailchimpCredentials,
  // Mailchimp allows ten requests at once per user, shared with the user's other apps, and
  // documents no per-minute budget.
  rateLimit: { concurrency: 1, requestsPerMinute: 300, sharedBy: "account" },

  async check(ctx) {
    await connectedAccount(ctx, ctx.config.accountId);
    await probeReports(ctx);
    await listStores(ctx);
    return { ok: true };
  },

  describeAccount: async (ctx) => accountInfo(await connectedAccount(ctx, ctx.config.accountId)),

  // A key reaches exactly one account.
  listAccounts: async (ctx: AccountContext<MailchimpCredentials>) => [
    accountInfo(await getAccount(ctx)),
  ],

  streams: [
    defineStream<Config, MailchimpCredentials, CampaignRow>({
      name: "campaigns",
      grain: "day",
      timeZone: "account",
      // Opens, clicks and orders keep landing for days after a send, as Klaviyo's and HubSpot's do.
      restatementWindowDays: 60,
      rowSchema: campaignRow,
      measures: [
        "recipients",
        "delivered",
        "bounced",
        "opens",
        "clicks",
        "unsubscribes",
        "conversions",
        "conversionValue",
      ],
      key: ["campaignId"],
      read: async (ctx, { window }) => ({ rows: await readCampaigns(ctx, window), cursor: null }),
    }),
  ],
});
