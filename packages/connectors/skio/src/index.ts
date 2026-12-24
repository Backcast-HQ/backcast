// The Skio connector (ADR 0057): a store's subscriptions, one record per subscription line restated
// by its id, and a daily count of the active ones. Skio is its own source, for subscriptions only:
// it writes no charges, since Skio gives no refunds or payment status, and binds no store revenue
// or orders, which stay Shopify's. One API token reaches one store. It only ever sends queries.

import {
  addDays,
  defineConnector,
  defineStream,
  PermanentError,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
  type ReadRequest,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  CLOCK,
  credentialsSchema,
  readSite,
  skioQuery,
  type CallContext,
  type Credentials,
  type Site,
} from "./client.ts";
import {
  ACTIVE_STATUSES,
  snapshotRow,
  subscriptionRow,
  toSnapshotRows,
  toSubscriptionRows,
  type SnapshotRow,
  type SubscriptionRow,
} from "./rows.ts";

export {
  API_URL,
  CLOCK,
  instantOf,
  isQueryDocument,
  readSite,
  SITE_QUERY,
  skioError,
  skioQuery,
} from "./client.ts";
export {
  ACTIVE_STATUSES,
  amount,
  intervalOf,
  lineIdOf,
  reasonOf,
  REASON_MAX,
  STATUSES,
  toSnapshotRows,
  toSubscriptionRows,
} from "./rows.ts";
export type { Credentials, Site, SnapshotRow, SubscriptionRow };

export const configSchema = z.object({
  /** Skio's id for the store (a UUID), as its subscriptions and products name it. */
  siteId: z.uuid("a Skio store id, a UUID"),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

const DAY_MS = 86_400_000;
/**
 * An incremental read goes back to the last clean read's start less this much, so a change Skio
 * stamps a little late isn't missed, and at least to the restatement window's first day: the
 * trailing two months are read again every sync (ADR 0057).
 */
export const UPDATED_OVERLAP_MS = 2 * DAY_MS;
/** The trailing days every sync reads again. */
export const RESTATEMENT_DAYS = 60;
/**
 * Subscriptions backfill every one the store ever had: new and canceled counts read when each was
 * created and canceled. Ten years, the most the SDK plans, and the oldest window reads everything
 * changed before its end, so a subscription untouched since is still read.
 */
export const SUBSCRIPTION_BACKFILL_DAYS = 3660;
/** Subscriptions a page: Skio's own examples page by 100. Tests set a smaller one. */
export const PAGING = { size: 100 };

/**
 * Every field the connector reads, and nothing about a customer: no StorefrontUser, address,
 * payment method, order or note, and never the cancel flow's `otherReasonBody`, the customer's own
 * words (ADR 0057). Four levels deep at most, as Skio allows.
 */
export const SUBSCRIPTIONS_QUERY = `query SkioSubscriptions($where: Subscription_bool_exp!, $limit: Int!) {
  Subscriptions(where: $where, order_by: [{ id: asc }], limit: $limit) {
    id
    status
    createdAt
    updatedAt
    cancelledAt
    currencyCode
    BillingPolicy { interval intervalCount }
    SubscriptionLines {
      platformId
      updatedAt
      removedAt
      quantity
      priceWithoutDiscount
      isPrepaid
      ProductVariant { platformId title Product { platformId title } }
    }
    CancelFlowSessions { createdAt CancelFlowReason { reason } }
  }
}`;

const page = z.object({ Subscriptions: z.array(z.object({ id: z.string() }).loose()) }).loose();

/**
 * Every subscription matching `where`, a page at a time, by id: each page asks for ids after the
 * last one seen, so a subscription that changes while the list is read is never skipped.
 */
export async function* listSubscriptions(
  ctx: CallContext,
  where: Record<string, unknown>,
  what: string,
): AsyncGenerator<unknown> {
  let after: string | null = null;
  for (;;) {
    const filter: Record<string, unknown> =
      after === null ? where : { _and: [where, { id: { _gt: after } }] };
    const parsed = page.safeParse(
      await skioQuery(ctx, SUBSCRIPTIONS_QUERY, { where: filter, limit: PAGING.size }, what),
    );
    // Anything but a list fails: read as no rows, a load could replace real ones with nothing.
    if (!parsed.success) throw new PermanentError(`Skio answered ${what} in an unknown shape`);
    const items = parsed.data.Subscriptions;
    yield* items;
    if (items.length < PAGING.size) return;
    const last = items.at(-1)?.id ?? null;
    if (last === null || (after !== null && last <= after)) {
      throw new PermanentError(`Skio repeated a page listing ${what}`);
    }
    after = last;
  }
}

/** The token's store, after checking it's still the connection's store. */
async function connectedSite(ctx: Ctx): Promise<Site> {
  const site = await readSite(ctx);
  if (site.id !== ctx.config.siteId) {
    // Another store's token would mix two stores' subscriptions (ADR 0057).
    throw new PermanentError(
      `This Skio API token is for another store than this connection's. Paste a token from the connected store`,
    );
  }
  return site;
}

const storeOf = (ctx: Ctx, site: Site) => ({
  currency: site.currency,
  // A store with no zone set keeps the connection's, so source_tz is always a real zone.
  timeZone: site.timeZone ?? ctx.accountTimeZone,
});

/** A day's first or last instant in UTC, widened by `slackDays`. */
function boundary(day: string, slackDays: number, end = false): string {
  const ms = Date.parse(`${day}T${end ? "23:59:59" : "00:00:00"}Z`) + slackDays * DAY_MS;
  return new Date(ms).toISOString();
}

/** Subscriptions changed in `range`: the subscription itself, or any of its lines. */
const changedIn = (range: Record<string, string>) => ({
  _or: [{ updatedAt: range }, { SubscriptionLines: { updatedAt: range } }],
});

/** Whether a backfill window is the oldest the SDK plans, with nothing before it. */
function oldestWindow(window: DateWindow): boolean {
  const today = CLOCK.now().toISOString().slice(0, 10);
  // The oldest window starts SUBSCRIPTION_BACKFILL_DAYS - 1 days before the connection's today,
  // which is a day either side of UTC's.
  return window.from <= addDays(today, -(SUBSCRIPTION_BACKFILL_DAYS - 3));
}

/**
 * The filter for a read. An incremental read takes everything changed since the earlier of the
 * last clean read's start less two days and the window's first day (the trailing two months),
 * with no end. A backfill window reads by its days, a day wider each side for zones, and the
 * oldest window reads everything before its end.
 */
export function readFilter(request: ReadRequest): Record<string, unknown> {
  const { window, mode, state } = request;
  if (mode === "incremental") {
    const trailing = Date.parse(boundary(window.from, -1));
    const cursor = state?.cursor ? Date.parse(state.cursor) - UPDATED_OVERLAP_MS : Number.NaN;
    const since = Number.isFinite(cursor) ? Math.min(cursor, trailing) : trailing;
    return changedIn({ _gte: new Date(since).toISOString() });
  }
  return changedIn({
    ...(oldestWindow(window) ? {} : { _gte: boundary(window.from, -1) }),
    _lte: boundary(window.to, 1, true),
  });
}

const inWindow = (day: string, window: DateWindow) => day >= window.from && day <= window.to;

/** Subscription lines changed in the request's range, each whole. */
export async function readSubscriptions(
  ctx: Ctx,
  request: ReadRequest,
): Promise<{ rows: SubscriptionRow[]; cursor: string | null }> {
  const startedAt = CLOCK.now().toISOString();
  const store = storeOf(ctx, await connectedSite(ctx));
  const rows = new Map<string, SubscriptionRow>();
  for await (const raw of listSubscriptions(ctx, readFilter(request), "subscriptions")) {
    for (const row of toSubscriptionRows(raw, ctx.accountTimeZone, store)) {
      // A backfill window places each by the day it last changed; only the oldest reads earlier.
      if (request.mode === "backfill") {
        if (row.date > request.window.to) continue;
        if (!oldestWindow(request.window) && !inWindow(row.date, request.window)) continue;
      }
      // Changed after this read began: the next read has it.
      if (row.happenedAt > startedAt) continue;
      const seen = rows.get(row.subscriptionId);
      if (!seen || seen.happenedAt <= row.happenedAt) rows.set(row.subscriptionId, row);
    }
  }
  const cursor = request.mode === "incremental" ? startedAt : (request.state?.cursor ?? null);
  return { rows: [...rows.values()], cursor };
}

/** Every active line, counted by product, interval and currency, dated the window's day. */
export async function readSnapshot(ctx: Ctx, window: DateWindow): Promise<SnapshotRow[]> {
  const site = await connectedSite(ctx);
  const store = storeOf(ctx, site);
  const active: SubscriptionRow[] = [];
  const seen = new Set<string>();
  for await (const raw of listSubscriptions(
    ctx,
    { status: { _in: ACTIVE_STATUSES } },
    "active subscriptions",
  )) {
    for (const row of toSubscriptionRows(raw, ctx.accountTimeZone, store)) {
      // A removed line is no longer active; each line counts once.
      if (row.status !== "active" || seen.has(row.subscriptionId)) continue;
      seen.add(row.subscriptionId);
      active.push(row);
    }
  }
  return toSnapshotRows(active, window.to, store.timeZone);
}

function info(site: Site): AccountInfo {
  return {
    id: site.id,
    name: `Skio store ${site.id.slice(0, 8)}`,
    // The connection takes the brand's reporting zone: every day is the brand's (ADR 0057).
    timeZone: null,
    currency: site.currency,
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "skio",
  name: "Skio",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://code.skio.com/" },
  configSchema,
  credentialsSchema,
  // Skio allows 30,000 requests a minute per store; a sync needs far fewer.
  rateLimit: { concurrency: 1, requestsPerMinute: 600 },

  async check(ctx) {
    await connectedSite(ctx);
    return { ok: true };
  },

  describeAccount: async (ctx) => info(await connectedSite(ctx)),

  // A token reaches exactly one store.
  listAccounts: async (ctx) => [info(await readSite(ctx))],

  streams: [
    defineStream<Config, Credentials, SubscriptionRow>({
      name: "subscriptions",
      grain: "record",
      timeZone: "account",
      timestampColumn: "happenedAt",
      restateBy: "subscriptionId",
      // Every sync reads what changed since the last one and the trailing two months (ADR 0057).
      // Skio can't list every live id, so there's no ADR 0041 check: a deleted subscription stays
      // as last seen.
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: SUBSCRIPTION_BACKFILL_DAYS,
      rowSchema: subscriptionRow,
      key: ["subscriptionId"],
      read: (ctx, request) => readSubscriptions(ctx, request),
    }),
    defineStream<Config, Credentials, SnapshotRow>({
      name: "subscription_snapshot",
      grain: "snapshot",
      timeZone: "account",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      rowSchema: snapshotRow,
      measures: ["activeSubscriptions", "activeQuantity", "activePrice"],
      key: ["productId", "intervalUnit", "intervalFrequency", "currency"],
      read: async (ctx, { window }) => ({ rows: await readSnapshot(ctx, window), cursor: null }),
    }),
  ],
});
