// The Recharge connector (ADR 0048): a store's subscriptions and the charges that took money, as
// records restated by id, and a daily count of the active subscriptions. Recharge is its own source:
// none of it binds store revenue or orders, which stay Shopify's. One API token reaches one store.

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
  checkedToken,
  credentialsSchema,
  listAll,
  readStore,
  type CallContext,
  type Credentials,
  type Store,
} from "./client.ts";
import {
  chargeRow,
  snapshotRow,
  subscriptionRow,
  toChargeRow,
  toSnapshotRows,
  toSubscriptionRow,
  type ChargeRow,
  type SnapshotRow,
  type SubscriptionRow,
} from "./rows.ts";

export {
  API_BASE,
  API_VERSION,
  checkedToken,
  instantOf,
  PACING,
  PAGE_SIZE,
  readStore,
  rechargeError,
  REQUIRED_SCOPES,
} from "./client.ts";
export {
  amount,
  reasonOf,
  REASON_MAX,
  toChargeRow,
  toSnapshotRows,
  toSubscriptionRow,
} from "./rows.ts";
export type { ChargeRow, Credentials, SnapshotRow, SubscriptionRow };

export const configSchema = z.object({
  /** Recharge's store id, as `GET /store` gives it. */
  storeId: z.string().regex(/^[0-9]{1,30}$/, "a Recharge store id such as 12345"),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Records are read by `updated_at` from the last clean read's start, less this much (ADR 0048), so
 * a change Recharge stamps a little late isn't missed.
 */
export const UPDATED_OVERLAP_MS = 2 * 86_400_000;
const DAY_MS = 86_400_000;
/**
 * Subscriptions backfill every one the store ever had: new and canceled counts read when each was
 * created and canceled. Ten years, the most the SDK plans, and the oldest window reads everything
 * changed before its end, so a subscription untouched since is still read.
 */
export const SUBSCRIPTION_BACKFILL_DAYS = 3660;
/** Charges backfill ADR 0002's twelve months, by when they were processed. */
export const CHARGE_BACKFILL_DAYS = 365;

/** The token's store, after checking the token and that it's still the connection's store. */
async function connectedStore(ctx: Ctx): Promise<Store> {
  await checkedToken(ctx);
  const store = await readStore(ctx);
  if (store.id !== ctx.config.storeId) {
    // Another store's token would mix two stores' subscriptions (ADR 0048).
    throw new PermanentError(
      `This Recharge API token is for store ${store.id}, not this connection's store ${ctx.config.storeId}. Paste a token from the connected store`,
    );
  }
  return store;
}

/** A day's start in UTC, as a Recharge filter value, widened by `slackDays`. */
function filterTime(day: string, slackDays: number, end = false): string {
  const ms = Date.parse(`${day}T${end ? "23:59:59" : "00:00:00"}Z`) + slackDays * DAY_MS;
  return new Date(ms).toISOString().slice(0, 19);
}

/**
 * The `updated_at` filters for a records read. An incremental read starts from the last clean
 * read's start (its cursor) less two days, or the window's first day on a first read, with no
 * end; the runner replaces exactly the records read. A backfill window reads by its days, a day
 * wider each side for zones, and the oldest window reads everything before its end.
 */
function updatedFilters(
  request: ReadRequest,
  oldest: (window: DateWindow) => boolean,
): Record<string, string> {
  const { window, mode, state } = request;
  if (mode === "incremental") {
    const since = state?.cursor ? Date.parse(state.cursor) : Number.NaN;
    const from = Number.isFinite(since)
      ? new Date(since - UPDATED_OVERLAP_MS).toISOString().slice(0, 19)
      : filterTime(window.from, -1);
    return { updated_at_min: from, sort_by: "updated_at-asc" };
  }
  return {
    ...(oldest(window) ? {} : { updated_at_min: filterTime(window.from, -1) }),
    updated_at_max: filterTime(window.to, 1, true),
    sort_by: "updated_at-asc",
  };
}

/** The cursor a read leaves: an incremental read's start; a backfill keeps the one it found. */
function cursorAfter(request: ReadRequest, startedAt: string): string | null {
  return request.mode === "incremental" ? startedAt : (request.state?.cursor ?? null);
}

const inWindow = (day: string, window: DateWindow) => day >= window.from && day <= window.to;

/** Whether a subscriptions backfill window is the oldest the SDK plans, with nothing before it. */
function oldestSubscriptionWindow(window: DateWindow): boolean {
  const today = new Date().toISOString().slice(0, 10);
  // The oldest window starts SUBSCRIPTION_BACKFILL_DAYS - 1 days before the connection's today,
  // which is a day either side of UTC's.
  return window.from <= addDays(today, -(SUBSCRIPTION_BACKFILL_DAYS - 3));
}

/** Subscriptions changed in the request's range, each whole. */
export async function readSubscriptions(
  ctx: Ctx,
  request: ReadRequest,
): Promise<{ rows: SubscriptionRow[]; cursor: string | null }> {
  const startedAt = new Date().toISOString();
  const store = await connectedStore(ctx);
  const filters = updatedFilters(request, oldestSubscriptionWindow);
  const rows = new Map<string, SubscriptionRow>();
  for await (const raw of listAll(
    ctx,
    "/subscriptions",
    "subscriptions",
    filters,
    "subscriptions",
  )) {
    const row = toSubscriptionRow(raw, ctx.accountTimeZone, store);
    // A backfill window places each by the day it last changed; only the oldest reads earlier.
    if (request.mode === "backfill" && row.date > request.window.to) continue;
    if (
      request.mode === "backfill" &&
      !oldestSubscriptionWindow(request.window) &&
      !inWindow(row.date, request.window)
    ) {
      continue;
    }
    // Changed after today began somewhere else: the next read has it.
    if (row.happenedAt > startedAt) continue;
    const seen = rows.get(row.subscriptionId);
    if (!seen || seen.happenedAt <= row.happenedAt) rows.set(row.subscriptionId, row);
  }
  return { rows: [...rows.values()], cursor: cursorAfter(request, startedAt) };
}

/**
 * Charges that took money, changed (incremental) or processed (backfill) in the request's range,
 * each whole. Queued, skipped, failed and manual-payment charges never land.
 */
export async function readCharges(
  ctx: Ctx,
  request: ReadRequest,
): Promise<{ rows: ChargeRow[]; cursor: string | null }> {
  const startedAt = new Date().toISOString();
  const store = await connectedStore(ctx);
  const { window } = request;
  const filters =
    request.mode === "incremental"
      ? updatedFilters(request, () => false)
      : {
          processed_at_min: filterTime(window.from, -1),
          processed_at_max: filterTime(window.to, 1, true),
        };
  const rows = new Map<string, ChargeRow>();
  for await (const raw of listAll(ctx, "/charges", "charges", filters, "charges")) {
    const row = toChargeRow(raw, ctx.accountTimeZone, store);
    if (row === null) continue;
    if (request.mode === "backfill" && !inWindow(row.date, window)) continue;
    if (row.processedAt > startedAt) continue;
    rows.set(row.chargeId, row);
  }
  return { rows: [...rows.values()], cursor: cursorAfter(request, startedAt) };
}

/** Every active subscription, counted by product, interval and currency, dated the window's day. */
export async function readSnapshot(ctx: Ctx, window: DateWindow): Promise<SnapshotRow[]> {
  const store = await connectedStore(ctx);
  const active: SubscriptionRow[] = [];
  const seen = new Set<string>();
  for await (const raw of listAll(
    ctx,
    "/subscriptions",
    "subscriptions",
    { status: "active" },
    "active subscriptions",
  )) {
    const row = toSubscriptionRow(raw, ctx.accountTimeZone, store);
    // Paging while subscriptions change can repeat one; each counts once.
    if (row.status !== "active" || seen.has(row.subscriptionId)) continue;
    seen.add(row.subscriptionId);
    active.push(row);
  }
  return toSnapshotRows(active, window.to, store.timeZone);
}

const idObject = z.object({ id: z.union([z.number().int().nonnegative(), z.string()]) }).loose();

/** Every subscription id the store still has, any status (ADR 0041). Never logged. */
export async function* listSubscriptionIds(ctx: CallContext): AsyncGenerator<string> {
  for await (const raw of listAll(ctx, "/subscriptions", "subscriptions", {}, "subscription ids")) {
    const parsed = idObject.safeParse(raw);
    if (!parsed.success) throw new PermanentError("Recharge sent a subscription with no id");
    yield String(parsed.data.id);
  }
}

function info(store: Store): AccountInfo {
  return {
    id: store.id,
    name: store.name,
    // The connection takes the brand's reporting zone: every day is the brand's (ADR 0048).
    timeZone: null,
    currency: store.currency,
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "recharge",
  name: "Recharge",
  sdkVersion: 1,
  api: {
    version: "2021-11",
    sunsetsOn: null,
    docsUrl: "https://developer.rechargepayments.com/2021-11/",
  },
  configSchema,
  credentialsSchema,
  // One call at a time; the client paces each token to 2 calls a second, Recharge's leak rate.
  rateLimit: { concurrency: 1, requestsPerMinute: 120 },

  async check(ctx) {
    await connectedStore(ctx);
    return { ok: true };
  },

  describeAccount: async (ctx) => info(await connectedStore(ctx)),

  // A token reaches exactly one store.
  listAccounts: async (ctx) => {
    await checkedToken(ctx);
    return [info(await readStore(ctx))];
  },

  streams: [
    defineStream<Config, Credentials, SubscriptionRow>({
      name: "subscriptions",
      grain: "record",
      timeZone: "account",
      timestampColumn: "happenedAt",
      restateBy: "subscriptionId",
      // Incremental reads go by updated_at from the last read, not by this window (ADR 0048).
      restatementWindowDays: 60,
      backfillDays: SUBSCRIPTION_BACKFILL_DAYS,
      rowSchema: subscriptionRow,
      key: ["subscriptionId"],
      read: (ctx, request) => readSubscriptions(ctx, request),
      // Weekly, every subscription Recharge still has: one deleted leaves on the next pass.
      liveIds: { everyHours: 168, list: (ctx) => listSubscriptionIds(ctx) },
    }),
    defineStream<Config, Credentials, ChargeRow>({
      name: "charges",
      grain: "record",
      timeZone: "account",
      timestampColumn: "processedAt",
      restateBy: "chargeId",
      restatementWindowDays: 60,
      backfillDays: CHARGE_BACKFILL_DAYS,
      rowSchema: chargeRow,
      key: ["chargeId"],
      read: (ctx, request) => readCharges(ctx, request),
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
