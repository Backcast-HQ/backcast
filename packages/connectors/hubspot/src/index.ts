// HubSpot (ADR 0022): CRM contacts as daily counts by lifecycle stage and original source, deals
// as records (replaced whole when they change, removed when HubSpot archives them), and marketing
// emails with their lifetime counters on the day each was published (ADR 0026). Days are the
// brand's reporting days: the connection takes the brand's zone when it's made, whatever zone the
// portal is set to.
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
  hubspotCredentials,
  hubspotJson,
  hubspotJsonUnlessForbidden,
  listArchived,
  listLiveIds,
  probeSearch,
  searchAll,
  type AccountDetails,
  type CrmRecord,
  type HubSpotCredentials,
} from "./api.ts";

export { classifyHubSpotError, hubspotCredentials, SEARCH_CAP } from "./api.ts";

const config = z.object({ portalId: z.string().regex(/^[1-9][0-9]{0,19}$/) });
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, HubSpotCredentials>;

const DAY_MS = 86_400_000;
const value = z.string().max(100);
const instant = z.iso.datetime({ offset: true });
const decimal = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

export const contactRow = z.object({
  date: z.iso.date(),
  lifecycleStage: value,
  originalSource: value,
  contacts: z.int().positive(),
});
export type ContactRow = z.infer<typeof contactRow>;

const liveDeal = z.object({
  /** The day of the deal's last change, in the connection's zone: where raw keeps it. */
  date: z.iso.date(),
  dealId: z.string().regex(/^[0-9]{1,30}$/),
  /** When the deal last changed, so raw retention never drops a deal that's still changing. */
  happenedAt: instant,
  /** When it was created: the day it counts as created on. */
  createdAt: instant,
  deleted: z.literal(false),
  closedAt: instant.nullable(),
  pipelineId: z.string().min(1).max(100),
  pipelineLabel: z.string(),
  stageId: z.string().min(1).max(100),
  stageLabel: z.string(),
  isClosed: z.boolean(),
  isWon: z.boolean(),
  amount: z.string().regex(decimal).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  originalSource: value,
});
const deletedDeal = z.object({
  date: z.iso.date(),
  dealId: z.string().regex(/^[0-9]{1,30}$/),
  happenedAt: instant,
  deleted: z.literal(true),
});
export const dealRow = z.discriminatedUnion("deleted", [liveDeal, deletedDeal]);
export type DealRow = z.infer<typeof dealRow>;

const count = z.int().nonnegative();

export const emailRow = z.object({
  /** The day it was published, in the connection's zone. */
  date: z.iso.date(),
  emailId: z.string().min(1).max(100),
  emailName: z.string(),
  /** HubSpot's `sent`. */
  recipients: count,
  delivered: count,
  /** HubSpot's `bounce`. */
  bounced: count,
  /** HubSpot's own `open` and `click` counts (ADR 0026). */
  opens: count,
  clicks: count,
  /** HubSpot's `unsubscribed`. */
  unsubscribes: count,
  /** The portal's company currency: the email tables carry one, though HubSpot has no values. */
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type EmailRow = z.infer<typeof emailRow>;

/**
 * The window as epoch milliseconds, a day wider each side: a local day is up to 14 hours off its
 * UTC day. Records are then placed by their day in the connection's zone.
 */
function bounds(window: DateWindow): [number, number] {
  return [
    Date.parse(`${window.from}T00:00:00Z`) - DAY_MS,
    Date.parse(`${window.to}T23:59:59.999Z`) + DAY_MS,
  ];
}

const inWindow = (day: string, window: DateWindow) => day >= window.from && day <= window.to;

/** A HubSpot timestamp (epoch milliseconds or ISO) as an ISO instant, or null. */
export function isoOf(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function required(rec: CrmRecord, property: string, what: string): string {
  const iso = isoOf(rec.properties[property]);
  if (iso === null) throw new PermanentError(`HubSpot sent ${what} ${rec.id} with no ${property}`);
  return iso;
}

export async function readContacts(ctx: Ctx, window: DateWindow): Promise<ContactRow[]> {
  await connectedAccount(ctx, ctx.config.portalId);
  const [from, to] = bounds(window);
  const records = await searchAll(
    ctx,
    "contacts",
    "createdate",
    ["createdate", "lifecyclestage", "hs_analytics_source"],
    from,
    to,
  );
  const counts = new Map<string, ContactRow>();
  for (const rec of records) {
    const date = dayIn(required(rec, "createdate", "contact"), ctx.accountTimeZone);
    if (!inWindow(date, window)) continue;
    const lifecycleStage = rec.properties.lifecyclestage ?? "";
    const originalSource = rec.properties.hs_analytics_source ?? "";
    const key = JSON.stringify([date, lifecycleStage, originalSource]);
    const row = counts.get(key);
    if (row) row.contacts += 1;
    else counts.set(key, { date, lifecycleStage, originalSource, contacts: 1 });
  }
  return [...counts.values()];
}

const pipelines = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      stages: z.array(z.object({ id: z.string(), label: z.string() })).default([]),
    }),
  ),
});

const DEAL_PROPERTIES = [
  "createdate",
  "closedate",
  "pipeline",
  "dealstage",
  "amount_in_home_currency",
  "hs_is_closed",
  "hs_is_closed_won",
  "hs_analytics_source",
  "hs_lastmodifieddate",
  "hs_v2_date_entered_current_stage",
] as const;

/** Each deal pipeline's name and its stages' names, by id. */
async function pipelineLabels(ctx: Ctx) {
  const body = pipelines.parse(
    await hubspotJson(ctx, "/crm/v3/pipelines/deals", "HubSpot deal pipelines"),
  );
  const pipelineNames = new Map<string, string>();
  const stageNames = new Map<string, string>();
  for (const p of body.results) {
    pipelineNames.set(p.id, p.label);
    for (const s of p.stages) stageNames.set(`${p.id}\u0000${s.id}`, s.label);
  }
  return { pipelineNames, stageNames };
}

/** An amount as an exact decimal string, or null with none. */
export function amountOf(raw: string | null | undefined, dealId: string): string | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const text = raw.trim();
  const n = Number(text);
  if (!Number.isFinite(n)) throw new PermanentError(`HubSpot deal ${dealId} has amount ${text}`);
  // HubSpot can send a value like 1500.0 or 1.5E3: kept exact where it's plain, else read once.
  const plain = /^-?\d+(\.\d+)?$/.test(text) ? text : n.toFixed(6);
  // toFixed gives an exponent past 1e21: far beyond any deal, and no exact digits to keep.
  if (!/^-?\d+(\.\d+)?$/.test(plain)) {
    throw new PermanentError(
      `HubSpot deal ${dealId} has amount ${text}, too large to keep exactly`,
    );
  }
  if (plain.startsWith("-")) return null;
  const [int = "0", frac = ""] = plain.split(".");
  // Rounded half up to the warehouse's six places, in integers so nothing is lost to floats.
  const units = BigInt(int + frac.slice(0, 6).padEnd(6, "0")) + ((frac[6] ?? "0") >= "5" ? 1n : 0n);
  const digits = units.toString().padStart(7, "0");
  const whole = digits.slice(0, -6);
  // Past the warehouse's 14 whole digits is a typo in the CRM, not a sale: left out like a
  // negative one, so one mistyped deal doesn't stop every deal syncing.
  if (whole.length > 14) return null;
  const trimmed = digits.slice(-6).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function dealRowOf(
  rec: CrmRecord,
  zone: string,
  account: AccountDetails,
  labels: Awaited<ReturnType<typeof pipelineLabels>>,
): Extract<DealRow, { deleted: false }> {
  const createdAt = required(rec, "createdate", "deal");
  const happenedAt = required(rec, "hs_lastmodifieddate", "deal");
  const p = rec.properties;
  const isClosed = p.hs_is_closed === "true";
  const isWon = isClosed && p.hs_is_closed_won === "true";
  // An open deal carries an expected close date: only a closed deal's is when it closed. HubSpot
  // sets it on closing; one cleared by hand falls back to when the deal entered its closed stage,
  // which doesn't move with later edits, and only then to its last change.
  const closedAt = isClosed
    ? (isoOf(p.closedate) ??
      isoOf(p.hs_v2_date_entered_current_stage) ??
      isoOf(p.hs_lastmodifieddate))
    : null;
  const pipelineId = p.pipeline || "default";
  const stageId = p.dealstage || "unknown";
  return {
    date: dayIn(happenedAt, zone),
    dealId: rec.id,
    happenedAt,
    createdAt,
    deleted: false,
    closedAt,
    pipelineId,
    pipelineLabel: labels.pipelineNames.get(pipelineId) ?? pipelineId,
    stageId,
    stageLabel: labels.stageNames.get(`${pipelineId}\u0000${stageId}`) ?? stageId,
    isClosed,
    isWon,
    amount: amountOf(p.amount_in_home_currency, rec.id),
    currency: account.companyCurrency,
    originalSource: p.hs_analytics_source ?? "",
  };
}

/** The first day the warehouse holds. */
const EARLIEST_DAY = "2000-01-01";

/**
 * Deals changed in the window, each whole, plus a tombstone for each deal HubSpot archived in it.
 * A backfill reads by last change too, not creation: a deal created years ago and won last month
 * changed when it was won, so the year's wins all load. HubSpot lists archived records for about
 * 90 days, so a deal deleted while syncing was off for longer stays until the weekly live-id
 * pass removes it (ADR 0041, and the docs page).
 */
export async function readDeals(ctx: Ctx, window: DateWindow): Promise<DealRow[]> {
  const account = await connectedAccount(ctx, ctx.config.portalId);
  const labels = await pipelineLabels(ctx);
  const [from, to] = bounds(window);
  const rows = new Map<string, DealRow>();
  for (const rec of await searchAll(
    ctx,
    "deals",
    "hs_lastmodifieddate",
    DEAL_PROPERTIES,
    from,
    to,
  )) {
    // A change can be to a deal of any age, and replaces the whole deal.
    const row = dealRowOf(rec, ctx.accountTimeZone, account, labels);
    // A creation date before 2000, or after the deal's last change, is a bad import (a 0 or a
    // typo): the warehouse holds no such day, so the deal is left out rather than stop every deal
    // syncing.
    const created = dayIn(row.createdAt, ctx.accountTimeZone);
    if (created < EARLIEST_DAY || row.createdAt > row.happenedAt) {
      ctx.log("hubspot deal with an impossible creation date left out", { deal: rec.id });
      continue;
    }
    // Changed after the window (the search reaches a day past it): the next window reads it.
    if (row.date > window.to) continue;
    rows.set(rec.id, row);
  }
  for (const rec of await listArchived(ctx, "deals")) {
    const at = isoOf(rec.archivedAt);
    if (at === null) continue;
    const date = dayIn(at, ctx.accountTimeZone);
    if (!inWindow(date, window) || rows.has(rec.id)) continue;
    rows.set(rec.id, { date, dealId: rec.id, happenedAt: at, deleted: true });
  }
  return [...rows.values()];
}

const emailPage = z.object({
  results: z.array(
    z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      name: z.string().optional(),
      publishDate: z.string().nullable().optional(),
      stats: z
        .object({ counters: z.record(z.string(), z.number().nullable()).optional() })
        .optional(),
    }),
  ),
  paging: z.object({ next: z.object({ after: z.string() }).optional() }).optional(),
});

/**
 * Delivered emails in one window above which no opens or clicks at all isn't believable: the
 * stats came back short (a token without the right scope, say), so the read fails rather than
 * store zeros.
 */
export const ENGAGEMENT_FLOOR = 1_000;

/**
 * One row per marketing email published in the window, on its day, with its lifetime counters.
 * Counters keep moving for days after a send, so the 60-day window re-reads them; after it they
 * freeze. A portal without Marketing Hub, or a token without the content scope, gets a 403: no
 * emails to read, not a fault, so contacts and deals carry on and the connection stays healthy.
 */
export async function readEmails(ctx: Ctx, window: DateWindow): Promise<EmailRow[]> {
  const account = await connectedAccount(ctx, ctx.config.portalId);
  const rows: EmailRow[] = [];
  let delivered = 0;
  let engaged = 0;
  let after: string | undefined;
  do {
    const params = new URLSearchParams({ limit: "100", includeStats: "true" });
    if (after !== undefined) params.set("after", after);
    const body = await hubspotJsonUnlessForbidden(
      ctx,
      `/marketing/v3/emails?${params}`,
      "HubSpot marketing emails",
    );
    if (body === null) {
      ctx.log("hubspot refused marketing emails: no Marketing Hub or no content scope");
      return [];
    }
    const page = emailPage.parse(body);
    for (const email of page.results) {
      const published = isoOf(email.publishDate);
      if (published === null) continue;
      const date = dayIn(published, ctx.accountTimeZone);
      if (!inWindow(date, window)) continue;
      const c = email.stats?.counters ?? {};
      const n = (k: string) => Math.max(0, Math.trunc(c[k] ?? 0));
      // A draft or a scheduled email has nothing sent yet: no row, not a row of zeros.
      if (n("sent") === 0) continue;
      rows.push({
        date,
        emailId: email.id,
        emailName: email.name ?? "",
        recipients: n("sent"),
        delivered: n("delivered"),
        bounced: n("bounce"),
        opens: n("open"),
        clicks: n("click"),
        unsubscribes: n("unsubscribed"),
        currency: account.companyCurrency,
      });
      delivered += n("delivered");
      engaged += n("open") + n("click");
    }
    after = page.paging?.next?.after;
  } while (after !== undefined);
  if (delivered >= ENGAGEMENT_FLOOR && engaged === 0) {
    throw new PermanentError(
      `HubSpot reported ${delivered} emails delivered in this window and no opens or clicks, so its stats came back incomplete: check the token has the content scope`,
    );
  }
  return rows;
}

function accountInfo(a: AccountDetails): AccountInfo {
  return {
    id: String(a.portalId),
    name: a.uiDomain ? `HubSpot ${a.portalId} (${a.uiDomain})` : `HubSpot ${a.portalId}`,
    // The connection takes the brand's reporting zone, never the portal's (ADR 0022).
    timeZone: null,
    currency: a.companyCurrency,
  };
}

export const connector = defineConnector<Config, HubSpotCredentials>({
  id: "hubspot",
  name: "HubSpot",
  sdkVersion: 1,
  api: {
    version: "v3",
    sunsetsOn: null,
    docsUrl: "https://developers.hubspot.com/changelog",
  },
  configSchema: config,
  credentialsSchema: hubspotCredentials,
  // Search allows five requests a second per portal; everything else 100 per 10 seconds per app.
  rateLimit: { concurrency: 1, requestsPerMinute: 240, sharedBy: "account" },

  async check(ctx) {
    await connectedAccount(ctx, ctx.config.portalId);
    await pipelineLabels(ctx);
    await probeSearch(ctx, "contacts");
    await probeSearch(ctx, "deals");
    return { ok: true };
  },

  describeAccount: async (ctx) => accountInfo(await connectedAccount(ctx, ctx.config.portalId)),

  // A service key or private app token reaches exactly one portal.
  listAccounts: async (ctx: AccountContext<HubSpotCredentials>) => [
    accountInfo(await getAccount(ctx)),
  ],

  streams: [
    defineStream<Config, HubSpotCredentials, ContactRow>({
      name: "contact_daily",
      grain: "day",
      timeZone: "account",
      // A contact's stage and source move after it's created; re-reading 60 days keeps recent
      // days current. Older days keep the stage they had when they left the window.
      restatementWindowDays: 60,
      rowSchema: contactRow,
      measures: ["contacts"],
      key: ["lifecycleStage", "originalSource"],
      read: async (ctx, { window }) => ({ rows: await readContacts(ctx, window), cursor: null }),
    }),
    defineStream<Config, HubSpotCredentials, DealRow>({
      name: "deals",
      grain: "record",
      timeZone: "account",
      timestampColumn: "happenedAt",
      restateBy: "dealId",
      restatementWindowDays: 60,
      rowSchema: dealRow,
      key: ["dealId"],
      read: async (ctx, { window }) => ({
        rows: await readDeals(ctx, window),
        cursor: null,
      }),
      // Weekly, every deal HubSpot still has: a deal deleted for good, or while syncing was off
      // past the archived list's 90 days, leaves on the next pass (ADR 0041).
      liveIds: { everyHours: 168, list: (ctx) => listLiveIds(ctx, "deals") },
    }),
    defineStream<Config, HubSpotCredentials, EmailRow>({
      name: "marketing_emails",
      grain: "day",
      timeZone: "account",
      // Opens and clicks keep landing for days after a send, as Klaviyo's do.
      restatementWindowDays: 60,
      rowSchema: emailRow,
      measures: ["recipients", "delivered", "bounced", "opens", "clicks", "unsubscribes"],
      key: ["emailId"],
      read: async (ctx, { window }) => ({ rows: await readEmails(ctx, window), cursor: null }),
    }),
  ],
});
