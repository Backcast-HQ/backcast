// The LinkedIn Ads connector: campaign performance, website conversions and Lead Gen Form leads,
// per day in UTC and the ad account's currency, read from the Marketing API's adAnalytics.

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
  API_VERSION,
  type CallContext,
  type Credentials,
  credentialsSchema,
  linkedinGet,
  memberId,
  refreshAccessToken,
  urnId,
} from "./client.ts";
import {
  ACTION_FIELDS,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignInfo,
  type CampaignReportRow,
  campaignReportRow,
  REPORT_FIELDS,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
import {
  periodSpans,
  REACH_FIELDS,
  type ReachPeriod,
  type ReachRow,
  reachRow,
  toReachRow,
} from "./reach.ts";

export { periodSpans, toReachRow } from "./reach.ts";
export type { ReachRow } from "./reach.ts";
export {
  API_BASE,
  API_VERSION,
  linkedinError,
  refreshAccessToken,
  TOKEN_URL,
  urnId,
} from "./client.ts";
export {
  ACTION_FIELDS,
  REPORT_FIELDS,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
export type { CampaignActionsRow, CampaignInfo, CampaignReportRow, Credentials };

export const configSchema = z.object({
  /** The ad account (sponsored account) id, digits only. */
  adAccountId: z.string().regex(/^\d{1,20}$/, "an ad account id such as 512345678"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * LinkedIn credits a conversion to the day of the click or view for up to 90 days (its longest
 * conversion window), so the last 90 days are re-read every run.
 */
const RESTATEMENT_DAYS = 90;
/** Between the daily full passes, only the last week is re-read: three requests become one. */
const QUICK_DAYS = 7;
/**
 * adAnalytics answers at most 15,000 elements and doesn't page, so campaigns times days must fit.
 * 31 days leaves room for about 480 campaigns running every day of the span; a fuller answer is
 * split in half and asked again (see readAnalytics).
 */
export const MAX_DAYS_PER_REQUEST = 31;
export const ELEMENT_CAP = 15_000;

const adAccount = z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().refine(Number.isSafeInteger)]),
  name: z.string().optional(),
  currency: z.string().optional(),
  /** ACTIVE, CANCELED, DRAFT, PENDING_DELETION, REMOVED. */
  status: z.string().optional(),
});
type AdAccount = z.infer<typeof adAccount>;

function info(a: AdAccount): AccountInfo {
  const id = String(a.id);
  return {
    id,
    name: a.name || `LinkedIn ad account ${id}`,
    // adAnalytics reports days in UTC whatever the account's own setting, and the API doesn't
    // say what that setting is.
    timeZone: null,
    currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
  };
}

async function readAccount(ctx: CallContext, id: string): Promise<AdAccount> {
  return adAccount.parse(await linkedinGet(ctx, `/adAccounts/${id}`));
}

/**
 * The account's currency: analytics elements don't carry one. Reading the account also guards each
 * read: adAnalytics answers an account the member can't see with no elements rather than an error,
 * and an empty window is one the load deletes stored rows against. The 403 here stops that first.
 */
async function currencyOf(ctx: CallContext, id: string): Promise<string> {
  const a = await readAccount(ctx, id);
  if (!a.currency || !/^[A-Z]{3}$/.test(a.currency)) {
    throw new PermanentError(`LinkedIn ad account ${id} has no ISO currency`);
  }
  return a.currency;
}

const searchPage = z.object({
  elements: z.array(z.unknown()).default([]),
  metadata: z.object({ nextPageToken: z.string().optional() }).optional(),
});

const CAMPAIGN_STATUSES = [
  "ACTIVE",
  "PAUSED",
  "ARCHIVED",
  "COMPLETED",
  "CANCELED",
  "DRAFT",
  "PENDING_DELETION",
  "REMOVED",
];
const GROUP_STATUSES = [
  "ACTIVE",
  "PAUSED",
  "ARCHIVED",
  "CANCELED",
  "DRAFT",
  "PENDING_DELETION",
  "REMOVED",
];

/** Every element of an ad account's `q=search` collection, in the given statuses, page by page. */
async function searchAll(
  ctx: CallContext,
  path: string,
  statuses: readonly string[],
): Promise<unknown[]> {
  const out: unknown[] = [];
  let token: string | undefined;
  do {
    const query = [
      "q=search",
      // LinkedIn wants search criteria; every status is named so a finished campaign keeps its name.
      `search=(status:(values:List(${statuses.join(",")})))`,
      // Under the 1,000 a search may return before LinkedIn refuses it as too many.
      "pageSize=500",
      ...(token ? [`pageToken=${encodeURIComponent(token)}`] : []),
    ].join("&");
    const page = searchPage.parse(await linkedinGet(ctx, path, query));
    out.push(...page.elements);
    token = page.metadata?.nextPageToken || undefined;
  } while (token);
  return out;
}

const campaignRecord = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  name: z.string().optional(),
  campaignGroup: z.string().optional(),
  objectiveType: z.string().optional(),
});
const groupRecord = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  name: z.string().optional(),
});

/**
 * Names, objectives and groups of the account's campaigns, every status included, so a finished
 * campaign's history keeps its name. adAnalytics returns only each campaign's URN.
 */
export async function loadCampaigns(
  ctx: CallContext,
  accountId: string,
): Promise<Map<string, CampaignInfo>> {
  const base = `/adAccounts/${accountId}`;
  const campaigns = (await searchAll(ctx, `${base}/adCampaigns`, CAMPAIGN_STATUSES)).map((c) =>
    campaignRecord.parse(c),
  );
  const groups = (await searchAll(ctx, `${base}/adCampaignGroups`, GROUP_STATUSES)).map((g) =>
    groupRecord.parse(g),
  );
  const groupNames = new Map(groups.map((g) => [g.id, g.name]));
  const out = new Map<string, CampaignInfo>();
  for (const c of campaigns) {
    const groupId = urnId(c.campaignGroup);
    const group = groupId ? groupNames.get(groupId) : undefined;
    out.set(c.id, {
      name: c.name ?? "",
      ...(c.objectiveType ? { objective: c.objectiveType } : {}),
      ...(group ? { group } : {}),
    });
  }
  return out;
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

function restliDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `(year:${y},month:${m},day:${d})`;
}

/** The adAnalytics query for one account and span: one element per campaign and day. */
export function analyticsQuery(accountId: string, span: DateWindow, fields: readonly string[]) {
  return [
    "q=analytics",
    "pivot=CAMPAIGN",
    "timeGranularity=DAILY",
    `dateRange=(start:${restliDate(span.from)},end:${restliDate(span.to)})`,
    `accounts=List(${encodeURIComponent(`urn:li:sponsoredAccount:${accountId}`)})`,
    `fields=${["dateRange", "pivotValues", ...fields].join(",")}`,
  ].join("&");
}

const analyticsPage = z.object({ elements: z.array(z.unknown()).default([]) });

/**
 * Reach for one level over one period: `timeGranularity=ALL`, so LinkedIn counts each member once
 * across the range. One element per campaign, or the account's one; far under the 15,000 cap.
 */
export async function readReach(
  ctx: CallContext,
  accountId: string,
  level: "campaign" | "account",
  span: DateWindow,
): Promise<unknown[]> {
  const query = [
    "q=analytics",
    `pivot=${level === "campaign" ? "CAMPAIGN" : "ACCOUNT"}`,
    "timeGranularity=ALL",
    `dateRange=(start:${restliDate(span.from)},end:${restliDate(span.to)})`,
    `accounts=List(${encodeURIComponent(`urn:li:sponsoredAccount:${accountId}`)})`,
    `fields=${REACH_FIELDS.join(",")}`,
  ].join("&");
  return analyticsPage.parse(await linkedinGet(ctx, "/adAnalytics", query)).elements;
}

/**
 * Reach once a day (ADR 0035), over a window the SDK starts on a period's first day: 14 days is
 * the current and previous week, 62 the current and previous month.
 */
const REACH_WINDOW_DAYS: Record<ReachPeriod, number> = { week: 14, month: 62 };

function reachStream(period: ReachPeriod) {
  return defineStream<Config, Credentials, ReachRow>({
    name: period === "week" ? "reach_weekly" : "reach_monthly",
    grain: period,
    timeZone: "utc",
    restatementWindowDays: REACH_WINDOW_DAYS[period],
    // LinkedIn keeps six months of daily data and rounds an older range out to whole months, which
    // no week is: weeks are read back 26 weeks only, months as far as campaigns.
    ...(period === "week" ? { backfillDays: 182 } : {}),
    everyHours: 24,
    rowSchema: reachRow,
    key: ["campaignId"],
    measures: ["reach", "impressions"],
    async read(ctx, { window }) {
      const id = ctx.config.adAccountId;
      // The account read first: adAnalytics answers an account the member can't see with nothing.
      await readAccount(ctx, id);
      const rows: ReachRow[] = [];
      let skipped = 0;
      for (const span of periodSpans(window, period)) {
        for (const level of ["campaign", "account"] as const) {
          for (const element of await readReach(ctx, id, level, span)) {
            const row = toReachRow(element, level, span);
            if (row) rows.push(row);
            else skipped++;
          }
        }
      }
      ctx.log("linkedin reach read", { period, window, rows: rows.length, skipped });
      return { rows, cursor: null };
    },
  });
}

/**
 * Every element over a window. An answer at the cap may be cut short, and a short window read as
 * whole is one the load deletes stored rows against, so a span that hits it is split in half and
 * asked again; a single day that still hits it fails the run.
 */
export async function readAnalytics(
  ctx: CallContext,
  accountId: string,
  window: DateWindow,
  fields: readonly string[],
): Promise<unknown[]> {
  const out: unknown[] = [];
  const queue = spans(window);
  while (queue.length > 0) {
    const span = queue.shift() as DateWindow;
    const { elements } = analyticsPage.parse(
      await linkedinGet(ctx, "/adAnalytics", analyticsQuery(accountId, span, fields)),
    );
    if (elements.length >= ELEMENT_CAP) {
      const days = daysBetween(span.from, span.to) + 1;
      if (days === 1) {
        throw new PermanentError(
          `LinkedIn adAnalytics hit its ${ELEMENT_CAP}-row cap for one day (${span.from})`,
        );
      }
      queue.unshift(...spans(span, Math.ceil(days / 2)));
      continue;
    }
    out.push(...elements);
  }
  return out;
}

/** Measures past this many fields at once are refused. */
const FIELD_LIMIT = 20;
const CAMPAIGN_FIELDS = Object.values(REPORT_FIELDS);
const CONVERSION_FIELDS = Object.values(ACTION_FIELDS).flatMap((a) =>
  a.value ? [a.count, a.value] : [a.count],
);
if (CAMPAIGN_FIELDS.length + 2 > FIELD_LIMIT || CONVERSION_FIELDS.length + 2 > FIELD_LIMIT) {
  throw new Error("LinkedIn takes at most 20 adAnalytics fields a request");
}

const adAccountUsers = z.object({
  elements: z.array(z.object({ account: z.string() })).default([]),
});

export const connector = defineConnector<Config, Credentials>({
  id: "linkedin-ads",
  name: "LinkedIn Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // LinkedIn retires each monthly version about a year after release, on a day it names later;
    // the month's first is the safe end.
    sunsetsOn: "2027-10-01",
    docsUrl: "https://learn.microsoft.com/en-us/linkedin/marketing/versioning",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 2 },

  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => memberId(ctx),

  async listAccounts(ctx) {
    // Every ad account the member has a Campaign Manager role on, any role.
    const users = adAccountUsers.parse(
      await linkedinGet(ctx, "/adAccountUsers", "q=authenticatedUser"),
    );
    const ids = [
      ...new Set(users.elements.map((u) => urnId(u.account)).filter((id) => id !== null)),
    ];
    const out: AccountInfo[] = [];
    for (const id of ids) {
      try {
        out.push(info(await readAccount(ctx, id)));
      } catch (error) {
        // An account the member can list but not open still belongs in the list, by its id.
        if (!(error instanceof AccessDeniedError)) throw error;
        out.push(info({ id }));
      }
    }
    return out;
  },

  async describeAccount(ctx) {
    return info(await readAccount(ctx, ctx.config.adAccountId));
  },

  async check(ctx) {
    try {
      await readAccount(ctx, ctx.config.adAccountId);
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
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignReportRow,
      key: ["campaignId"],
      measures: [
        "impressions",
        "clicks",
        "landingPageClicks",
        "spend",
        "likes",
        "comments",
        "shares",
        "follows",
        "videoViews",
        "engagements",
      ],
      async read(ctx, { window }) {
        const id = ctx.config.adAccountId;
        const currency = await currencyOf(ctx, id);
        const campaigns = await loadCampaigns(ctx, id);
        const elements = await readAnalytics(ctx, id, window, CAMPAIGN_FIELDS);
        const rows = elements.map((e) => toCampaignReportRow(e, campaigns, currency));
        ctx.log("linkedin campaign report read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      quickWindowDays: QUICK_DAYS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const id = ctx.config.adAccountId;
        const currency = await currencyOf(ctx, id);
        const elements = await readAnalytics(ctx, id, window, CONVERSION_FIELDS);
        const rows = elements.flatMap((e) => toCampaignActionsRows(e, currency));
        ctx.log("linkedin campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    reachStream("week"),
    reachStream("month"),
  ],
});
