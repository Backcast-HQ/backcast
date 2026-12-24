// Omnisend through its Reports API: email, SMS and push campaigns and automations per brand day,
// each message's results on the day it was sent, as Omnisend's own reports count them. Days are
// the brand's: Omnisend buckets days by whatever offset a query is written in, and the connection
// takes the brand's zone when it's made.
import {
  AccessDeniedError,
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
  credentialsSchema,
  currentBrand,
  listPages,
  omnisendJson,
  apiUrl,
  VERSION,
  type Brand,
  type CallContext,
  type Credentials,
} from "./api.ts";
import {
  mapReport,
  reportResponse,
  QUERIES_PER_REQUEST,
  requestBodies,
  spans,
  type ActivityType,
  type Totals,
} from "./reports.ts";

export { credentialsSchema, omnisendError, type Credentials } from "./api.ts";
export { channelOf, mapReport, numberToDecimal, requestBodies, spans } from "./reports.ts";

const config = z.object({
  /** The Omnisend brand the key belongs to. */
  brandId: z.string().min(1).max(100),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, Credentials>;

/** The clock windows are cut against, so tests can fix today. */
export const CLOCK = { now: (): Date => new Date() };

/**
 * What every row's conversions count: the orders Omnisend attributes to a message, and their
 * value. Omnisend names no conversion metric, so the warehouse keeps this one fixed id.
 */
export const CONVERSION_METRIC_ID = "omnisend_attributed_order";

const count = z.int().nonnegative();
const id = z.string().min(1).max(100);
const measures = {
  date: z.iso.date(),
  sendChannel: z.enum(["email", "sms", "mobile_push"]),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  conversionMetricId: z.literal(CONVERSION_METRIC_ID),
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

export const campaignRow = z.object({ ...measures, campaignId: id, campaignName: z.string() });
export type CampaignRow = z.infer<typeof campaignRow>;
export const automationRow = z.object({
  ...measures,
  automationId: id,
  automationName: z.string(),
});
export type AutomationRow = z.infer<typeof automationRow>;

function accountInfo(b: Brand): AccountInfo {
  const currency = b.currency?.trim().toUpperCase() ?? "";
  return {
    id: b.brandID,
    name: b.name?.trim() || b.website?.trim() || `Omnisend ${b.brandID}`,
    // The connection takes the brand's reporting zone, never the Omnisend brand's: Omnisend
    // buckets days in any offset it's asked for.
    timeZone: null,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
  };
}

/** The brand, after checking the key belongs to the configured one, with its currency. */
async function configuredBrand(ctx: Ctx): Promise<AccountInfo & { currency: string }> {
  const brand = accountInfo(await currentBrand(ctx));
  if (brand.id !== ctx.config.brandId) {
    throw new AccessDeniedError(
      `this Omnisend key belongs to brand ${brand.id}, not ${ctx.config.brandId}`,
    );
  }
  if (!brand.currency) throw new PermanentError("Omnisend brand has no currency");
  return { ...brand, currency: brand.currency };
}

/** Daily totals of one activity type over the window, every range asked in as few requests. */
export async function readTotals(
  ctx: Ctx,
  window: DateWindow,
  type: ActivityType,
): Promise<Totals[]> {
  const ranges = spans(window, ctx.accountTimeZone, CLOCK.now());
  const bodies = requestBodies(ranges, type);
  const out: Totals[] = [];
  for (const [i, body] of bodies.entries()) {
    const parsed = reportResponse.safeParse(
      await omnisendJson(ctx, apiUrl("/analytics/reports"), "Omnisend reports", body),
    );
    if (!parsed.success) throw new PermanentError("Omnisend answered reports in an unknown shape");
    const asked = ranges.slice(i * QUERIES_PER_REQUEST, (i + 1) * QUERIES_PER_REQUEST);
    out.push(...mapReport(parsed.data, asked, type));
  }
  return out;
}

const named = z.object({ id: z.string(), name: z.string().nullish() }).loose();

/**
 * The names of these campaigns or automations, newest first until each is found. One that's been
 * deleted keeps its history but no longer has a name.
 */
async function namesOf(
  ctx: CallContext,
  path: "/campaigns" | "/automations",
  ids: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const key = path.slice(1);
  for await (const item of listPages(
    ctx,
    path,
    key,
    `Omnisend ${key}`,
    () => names.size === ids.size,
  )) {
    const parsed = named.safeParse(item);
    if (!parsed.success) throw new PermanentError(`Omnisend listed ${key} in an unknown shape`);
    if (ids.has(parsed.data.id)) names.set(parsed.data.id, parsed.data.name ?? "");
  }
  return names;
}

export async function readCampaigns(ctx: Ctx, window: DateWindow): Promise<CampaignRow[]> {
  const { currency } = await configuredBrand(ctx);
  const totals = await readTotals(ctx, window, "Campaign");
  if (totals.length === 0) return [];
  const names = await namesOf(ctx, "/campaigns", new Set(totals.map((t) => t.activityId)));
  return totals.map(({ activityId, ...m }) => ({
    ...m,
    campaignId: activityId,
    campaignName: names.get(activityId) ?? "",
    conversionMetricId: CONVERSION_METRIC_ID,
    currency,
  }));
}

export async function readAutomations(ctx: Ctx, window: DateWindow): Promise<AutomationRow[]> {
  const { currency } = await configuredBrand(ctx);
  const totals = await readTotals(ctx, window, "Automation");
  if (totals.length === 0) return [];
  const names = await namesOf(ctx, "/automations", new Set(totals.map((t) => t.activityId)));
  return totals.map(({ activityId, ...m }) => ({
    ...m,
    automationId: activityId,
    automationName: names.get(activityId) ?? "",
    conversionMetricId: CONVERSION_METRIC_ID,
    currency,
  }));
}

export const connector = defineConnector<Config, Credentials>({
  id: "omnisend",
  name: "Omnisend",
  sdkVersion: 1,
  api: {
    version: VERSION,
    sunsetsOn: null,
    docsUrl: "https://api-docs.omnisend.com/reference/overview",
  },
  configSchema: config,
  credentialsSchema,
  // Reports allow 10 requests a minute and 55 a day per brand; the rest of the API 400 a minute.
  // Every request is held to the reports' minute, shared by each connection to the brand.
  rateLimit: { concurrency: 1, requestsPerMinute: 10, sharedBy: "account" },

  async check(ctx) {
    await configuredBrand(ctx);
    return { ok: true };
  },

  describeAccount: async (ctx) => accountInfo(await currentBrand(ctx)),

  // A key belongs to exactly one brand.
  listAccounts: async (ctx) => [accountInfo(await currentBrand(ctx))],

  streams: [
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_daily",
      grain: "day",
      timeZone: "account",
      // Opens, clicks and orders keep landing on a message's send day after it goes out, as
      // Klaviyo's do.
      restatementWindowDays: 60,
      // Every run costs a reports request of the brand's 55 a day: four runs a day for each
      // stream leaves room for the backfill and for retries.
      everyHours: 6,
      rowSchema: campaignRow,
      measures: MEASURES,
      key: ["campaignId", "sendChannel"],
      read: async (ctx, { window }) => ({ rows: await readCampaigns(ctx, window), cursor: null }),
    }),
    defineStream<Config, Credentials, AutomationRow>({
      name: "automation_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 60,
      everyHours: 6,
      rowSchema: automationRow,
      measures: MEASURES,
      key: ["automationId", "sendChannel"],
      read: async (ctx, { window }) => ({ rows: await readAutomations(ctx, window), cursor: null }),
    }),
  ],
});
