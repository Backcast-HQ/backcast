// Loads the demo year into its own workspace through the same path as a real sync: each stream's
// rows land in raw (by month window, or by batch of orders for Shopify), then load into wh through
// the stream's mapping. Idempotent: the workspace, brand and connections have fixed ids, and every
// load is delete-and-insert, so a second run leaves the same rows.
import { randomUUID } from "node:crypto";
import type { BaseRow } from "@backcast/connectors-sdk";
import {
  brands,
  connections,
  createCustomMetric,
  createLookup,
  effortLinks,
  listCustomMetrics,
  listLookups,
  postgresError,
  syncState,
  workspaces,
  type Connection,
} from "@backcast/db";
import type { CustomMetricInput, MetricNode, SourceConditions } from "@backcast/core";
import { discoverEfforts } from "@backcast/goals";
import { checkCustomMetric } from "@backcast/semantic";
import { and, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { mappings, rawDestination } from "@backcast/warehouse";
import { DEMO_FROM, DEMO_TO } from "./calendar.ts";
import { DEMO_BRAND, generateDemo, type DemoDataset } from "./generate.ts";
import { formRows, loadDemoPicks, networkRows, quoteRows } from "./picks.ts";
import { DEMO_WORKSPACE } from "./workspace.ts";
import { SEMRUSH_COMPETITORS, SEMRUSH_DOMAIN } from "./semrush.ts";
import { YOUTUBE_CHANNEL } from "./youtube.ts";

export { DEMO_WORKSPACE };
const DEMO_BRAND_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";

type StreamName = keyof DemoDataset["streams"];
type Provider =
  "google-ads" | "meta-ads" | "gsc" | "ga4" | "klaviyo" | "shopify" | "youtube" | "semrush";

/** Each provider's demo connection: a fixed id and the zone its platform reports days in. */
const CONNECTIONS: Record<
  Provider,
  {
    id: string;
    account: string;
    timeZone: string;
    currency?: null;
    config?: Record<string, unknown>;
  }
> = {
  "google-ads": {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de101",
    account: "555-000-1234",
    timeZone: DEMO_BRAND.reportingTimeZone,
  },
  "meta-ads": {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de102",
    account: "act_5550001234",
    timeZone: DEMO_BRAND.reportingTimeZone,
  },
  // Search Console's days are always Pacific.
  gsc: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de103",
    account: "sc-domain:fernhill.example",
    timeZone: mappings.GSC_TZ,
  },
  ga4: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de104",
    account: "properties/555000123",
    timeZone: DEMO_BRAND.reportingTimeZone,
  },
  klaviyo: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de105",
    account: "DemoKL",
    timeZone: DEMO_BRAND.reportingTimeZone,
  },
  shopify: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de106",
    account: "fernhill-demo.myshopify.com",
    timeZone: DEMO_BRAND.reportingTimeZone,
  },
  // YouTube Analytics' days are always Pacific, and organic social has no currency (ADR 0022).
  youtube: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de107",
    account: YOUTUBE_CHANNEL,
    timeZone: "America/Los_Angeles",
    currency: null,
  },
  // Semrush's days are UTC and its amounts USD (ADR 0022); it reads the brand's competitors.
  semrush: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de108",
    account: SEMRUSH_DOMAIN,
    timeZone: "UTC",
    config: { domain: SEMRUSH_DOMAIN, market: "us", competitors: [...SEMRUSH_COMPETITORS] },
  },
};

/** The demo connections whose campaigns and flows become efforts. */
const DISCOVERED = ["google-ads", "meta-ads", "klaviyo"] as const;

/** How each demo stream lands: its row key, and for Shopify, the order it restates by. */
const STREAMS = {
  "google-ads/campaign_performance_daily": { key: ["campaignId"] },
  "google-ads/conversion_action_daily": { key: ["campaignId", "conversionActionId"] },
  "meta-ads/campaign_insights_daily": { key: ["campaignId"] },
  "meta-ads/campaign_actions_daily": { key: ["campaignId", "actionType"] },
  // Below the campaign, and reach at its own period (ADR 0035).
  "google-ads/ad_group_daily": { key: ["campaignId", "adGroupId"] },
  "google-ads/ad_daily": { key: ["campaignId", "adGroupId", "adId"] },
  "google-ads/device_daily": { key: ["campaignId", "device"] },
  "google-ads/keyword_daily": { key: ["campaignId", "adGroupId", "criterionId"] },
  "google-ads/search_term_daily": {
    key: ["campaignId", "adGroupId", "kind", "searchTerm", "matchType"],
  },
  "google-ads/ad_group_action_daily": {
    key: ["campaignId", "adGroupId", "conversionActionId"],
  },
  "google-ads/search_share_daily": { key: ["campaignId", "adGroupId"] },
  "google-ads/reach_weekly": { key: ["campaignId"] },
  "google-ads/reach_monthly": { key: ["campaignId"] },
  "meta-ads/ad_set_insights_daily": { key: ["campaignId", "adSetId"] },
  "meta-ads/ad_insights_daily": { key: ["campaignId", "adSetId", "adId"] },
  "meta-ads/device_insights_daily": { key: ["campaignId", "device"] },
  "meta-ads/ad_actions_daily": { key: ["campaignId", "adSetId", "adId", "actionType"] },
  "meta-ads/device_actions_daily": { key: ["campaignId", "device", "actionType"] },
  "meta-ads/reach_weekly": { key: ["campaignId"] },
  "meta-ads/reach_monthly": { key: ["campaignId"] },
  "gsc/search_by_device_daily": { key: ["device"] },
  "gsc/search_by_query_daily": { key: ["kind", "query"] },
  "ga4/sessions_by_channel_daily": { key: ["channelGroup", "source", "medium"] },
  "ga4/key_events_daily": { key: ["channelGroup", "eventName"] },
  "ga4/geo_daily": { key: ["countryId", "region", "channelGroup"] },
  "ga4/campaign_daily": { key: ["campaignName", "campaignId", "source", "medium", "channelGroup"] },
  "ga4/device_daily": { key: ["deviceCategory", "newVsReturning", "channelGroup"] },
  "ga4/landing_page_daily": { key: ["landingPage", "channelGroup"] },
  "ga4/page_daily": { key: ["pagePath", "channelGroup"] },
  "ga4/events_daily": { key: ["eventName", "channelGroup"] },
  "ga4/items_daily": { key: ["itemId", "itemName", "itemBrand", "itemCategory"] },
  "ga4/users_daily": { key: ["channelGroup"] },
  "ga4/users_weekly": { key: ["channelGroup"] },
  "ga4/users_monthly": { key: ["channelGroup"] },
  "klaviyo/campaign_performance_daily": { key: ["campaignId", "sendChannel"] },
  "klaviyo/flow_performance_daily": { key: ["flowId", "sendChannel"] },
  "shopify/orders": { key: ["orderId"], restateBy: "orderId" },
  "shopify/sales": { key: ["saleId"], restateBy: "orderId" },
  // The connector's stream keys (packages/connectors/youtube). The top videos land before the
  // channel's days, whose load recomputes (other) from them, as a real sync's order allows.
  "youtube/video_daily": { key: ["channelId", "videoId"] },
  "youtube/channel_daily": { key: ["channelId"] },
  "youtube/channel_snapshot": { key: ["channelId"] },
  "youtube/traffic_daily": { key: ["channelId", "trafficSource", "contentType"] },
  // The connector's stream keys (packages/connectors/semrush).
  "semrush/domain_monthly": { key: ["domain", "market"] },
  "semrush/backlinks_monthly": { key: ["domain"] },
  "semrush/position_tracking": { key: ["trackingId", "keyword"] },
} satisfies Record<StreamName, { key: string[]; restateBy?: string }>;

// Orders per Shopify batch: one raw landing and one group load each.
const ORDER_BATCH = 1000;

export interface LoadDemoOptions {
  /** Load only days (and orders placed) in this range, inside the demo year. Default: all of it. */
  from?: string;
  to?: string;
  /** Progress lines, one per stream. */
  log?: (line: string) => void;
  /**
   * Stops the load between steps (a month or a batch of orders) once aborted, as when the job
   * running it has been given up on. Every step is delete-and-insert, so a stopped load leaves
   * whole months and batches, and the next load redoes it all.
   */
  signal?: AbortSignal;
}

/** Creates the demo workspace if needed and (re)loads its data. Returns the wh rows loaded. */
export async function loadDemo(db: Connection, opts: LoadDemoOptions = {}): Promise<number> {
  const from = z.iso.date().parse(opts.from ?? DEMO_FROM);
  const to = z.iso.date().parse(opts.to ?? DEMO_TO);
  if (from > to) throw new Error(`the range ${from} to ${to} is backwards`);
  if (from < DEMO_FROM || to > DEMO_TO) {
    throw new Error(`the demo covers ${DEMO_FROM} to ${DEMO_TO}; ${from} to ${to} is outside it`);
  }
  await createWorkspace(db);
  const data = generateDemo();
  const runId = randomUUID();
  // Orders placed in range, and older orders with a return in range, so the range's net sales are
  // whole. Each is loaded with every row it has.
  const inRange = (date: string) => date >= from && date <= to;
  const orderIds = [
    ...new Set([
      ...data.streams["shopify/orders"].filter((o) => inRange(o.date)).map((o) => o.orderId),
      ...data.streams["shopify/sales"].filter((r) => inRange(r.date)).map((r) => r.orderId),
    ]),
  ];
  let loaded = 0;
  for (const name of Object.keys(STREAMS) as StreamName[]) {
    const [provider, stream] = name.split("/") as [Provider, string];
    const spec: { key: string[]; restateBy?: string } = STREAMS[name];
    const connection = CONNECTIONS[provider];
    const raw = rawDestination({
      db,
      workspaceId: DEMO_WORKSPACE.id,
      runId,
      streams: [{ name: stream, ...spec }],
    });
    const rows: readonly BaseRow[] = data.streams[name];
    const base = {
      db,
      workspaceId: DEMO_WORKSPACE.id,
      connectionId: connection.id,
      stream,
      runId,
      sourceTz: connection.timeZone,
    };
    let count = 0;
    if (spec.restateBy) {
      const load = mappings.groupLoaderFor(provider, stream);
      if (!load) throw new Error(`no group mapping for ${name}`);
      const orders = orderIds;
      const byOrder = groupBy(rows, (r) => (r as unknown as { orderId: string }).orderId);
      for (let i = 0; i < orders.length; i += ORDER_BATCH) {
        opts.signal?.throwIfAborted();
        const groups = orders.slice(i, i + ORDER_BATCH);
        const batch = groups.flatMap((id) => byOrder.get(id) ?? []);
        await raw.replaceGroups(connection.id, stream, spec.restateBy, groups, batch);
        count += await load({ ...base, groups, reportTz: DEMO_BRAND.reportingTimeZone });
      }
    } else {
      const load = mappings.windowLoaderFor(provider, stream);
      if (!load) throw new Error(`no window mapping for ${name}`);
      for (const window of monthWindows(from, to)) {
        opts.signal?.throwIfAborted();
        const inWindow = rows.filter((r) => r.date >= window.from && r.date <= window.to);
        await raw.replaceWindow(connection.id, stream, window, inWindow);
        count += await load({ ...base, window });
      }
    }
    await recordSync(db, connection.id, stream, from, from === DEMO_FROM && to === DEMO_TO);
    opts.log?.(`${name}: ${count} rows`);
    loaded += count;
  }
  opts.signal?.throwIfAborted();
  await discoverDemoEfforts(db, to);
  await createDemoLookup(db);
  await createDemoCustomMetrics(db);
  // Picked fields (ADR 0044) on GA4 and Google Ads, cut from the rows just loaded.
  loaded += await loadDemoPicks(db, {
    workspaceId: DEMO_WORKSPACE.id,
    brandId: DEMO_BRAND_ID,
    runId,
    sourceTz: DEMO_BRAND.reportingTimeZone,
    windows: monthWindows(from, to),
    connections: { ga4: CONNECTIONS.ga4.id, "google-ads": CONNECTIONS["google-ads"].id },
    rows: {
      ga4: [
        ...formRows(data.streams["ga4/events_daily"]),
        ...quoteRows(data.streams["ga4/events_daily"]),
      ],
      "google-ads": networkRows(data.streams["google-ads/campaign_performance_daily"]),
    },
  });
  return loaded;
}

/**
 * An invented lookup (ADR 0043), so the demo and fixtures show one: the funnel's GA4 event names,
 * named, with the engagement events left unnamed so the list of values without a name has some.
 * Made once: a reload keeps it as the team left it.
 */
export const DEMO_LOOKUP = {
  key: "funnel_step",
  label: "Funnel step",
  source: "ga4",
  dimension: "web.event_name",
  fallback: { kind: "raw" },
} as const;
const DEMO_LOOKUP_ENTRIES = [
  { key: "page_view", value: "Viewed a page" },
  { key: "view_item", value: "Viewed a product" },
  { key: "add_to_cart", value: "Added to cart" },
  { key: "begin_checkout", value: "Started checkout" },
  { key: "purchase", value: "Bought" },
];

export async function createDemoLookup(db: Connection): Promise<void> {
  await db.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
    const own = await listLookups(tx, DEMO_BRAND_ID, { archived: true });
    if (own.some((l) => l.key === DEMO_LOOKUP.key)) return;
    await createLookup(
      tx,
      DEMO_WORKSPACE.id,
      DEMO_BRAND_ID,
      DEMO_LOOKUP,
      DEMO_LOOKUP_ENTRIES,
      null,
    );
  });
}

const metric = (key: string): MetricNode => ({ kind: "metric", key });
const brandCampaigns: SourceConditions = {
  source: "google-ads",
  match: "all",
  when: [{ field: "campaign_name", op: "contains", value: "brand" }],
};

/**
 * Invented custom metrics (ADR 0044, Decision 9), so the demo shows each kind: a filtered metric,
 * calculations over one source (one reading another custom metric), and one across three sources
 * (ADR 0045). In order, since one reads the one before. Made through the same checks as the
 * builder's.
 */
export const DEMO_CUSTOM_METRICS: readonly CustomMetricInput[] = [
  {
    key: "brand_search_spend",
    label: "Brand search spend",
    unit: "currency",
    direction: "neutral",
    definition: { kind: "filtered", of: metric("spend@google-ads"), where: [brandCampaigns] },
  },
  {
    key: "brand_search_share",
    label: "Brand search share of spend",
    unit: "percent",
    direction: "neutral",
    definition: {
      kind: "calculated",
      op: "multiply",
      left: {
        kind: "calculated",
        op: "divide",
        left: metric("metric.brand_search_spend@google-ads"),
        right: metric("spend@google-ads"),
      },
      right: { kind: "number", value: 100 },
    },
  },
  {
    key: "meta_cost_per_click",
    label: "Meta cost per click",
    unit: "currency",
    direction: "down",
    definition: {
      kind: "calculated",
      op: "divide",
      left: metric("spend@meta-ads"),
      right: metric("clicks@meta-ads"),
    },
  },
  {
    // Google Ads and Meta Ads spend over Shopify's orders: asked for as `metric.paid_cost_per_order`.
    key: "paid_cost_per_order",
    label: "Paid cost per order",
    unit: "currency",
    direction: "down",
    definition: {
      kind: "calculated",
      op: "divide",
      left: {
        kind: "calculated",
        op: "add",
        left: metric("spend@google-ads"),
        right: metric("spend@meta-ads"),
      },
      right: metric("orders@shopify"),
    },
  },
];

/**
 * Makes the demo's custom metrics, each once: a reload keeps them as the team left them, archived
 * or edited, and never makes one the team deleted twice in one load.
 */
export async function createDemoCustomMetrics(db: Connection): Promise<void> {
  await db.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
    const who = { workspaceId: DEMO_WORKSPACE.id, brandId: DEMO_BRAND_ID, userId: null };
    const taken = new Set([
      ...(await listCustomMetrics(tx, DEMO_BRAND_ID, { archived: true })).map((m) => m.key),
    ]);
    for (const m of DEMO_CUSTOM_METRICS) {
      if (!taken.has(m.key)) {
        await createCustomMetric(tx, { ...who, metric: m }, checkCustomMetric);
      }
    }
  });
}

/**
 * Turns the demo's campaigns and flows into efforts, as the worker does after each sync (ADR 0011),
 * so the goals screens have something to show. Discovery never makes an effort twice, so a reload
 * keeps the efforts and any engagements and targets set on them.
 */
async function discoverDemoEfforts(db: Connection, through: string): Promise<void> {
  for (const provider of DISCOVERED) {
    await db.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
      // As in the worker: a connection left out of reports makes no efforts.
      const [c] = await tx
        .select({ inReports: connections.inReports })
        .from(connections)
        .where(eq(connections.id, CONNECTIONS[provider].id));
      if (!c?.inReports) return;
      await discoverEfforts(
        tx,
        {
          workspaceId: DEMO_WORKSPACE.id,
          brandId: DEMO_BRAND_ID,
          id: CONNECTIONS[provider].id,
          provider,
        },
        // The last day loaded is the last complete one.
        { through },
      );
    });
  }
}

/** Creates or updates the demo workspace, brand and connections, by their fixed ids. */
async function createWorkspace(db: Connection): Promise<void> {
  try {
    await db.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
      const workspace = {
        name: DEMO_WORKSPACE.name,
        defaultCurrency: DEMO_BRAND.reportingCurrency,
        defaultTimeZone: DEMO_BRAND.reportingTimeZone,
      };
      // Conflicts on the id only: a clash on the slug is another workspace, and an error.
      await tx
        .insert(workspaces)
        .values({ id: DEMO_WORKSPACE.id, slug: DEMO_WORKSPACE.slug, ...workspace })
        .onConflictDoUpdate({ target: workspaces.id, set: workspace });
      // The competitors the brand's Semrush connection reads (ADR 0022, settled answer 6).
      const brand = { ...DEMO_BRAND, seoCompetitors: [...SEMRUSH_COMPETITORS] };
      await tx
        .insert(brands)
        .values({ workspaceId: DEMO_WORKSPACE.id, id: DEMO_BRAND_ID, ...brand })
        .onConflictDoUpdate({ target: brands.id, set: brand });
      for (const [provider, c] of Object.entries(CONNECTIONS)) {
        const fields = {
          externalAccountId: c.account,
          name: `${DEMO_BRAND.name}: ${provider}`,
          accountTimeZone: c.timeZone,
          accountCurrency: c.currency === null ? null : DEMO_BRAND.reportingCurrency,
          ...(c.config ? { config: c.config } : {}),
        };
        await tx
          .insert(connections)
          .values({
            workspaceId: DEMO_WORKSPACE.id,
            id: c.id,
            brandId: DEMO_BRAND_ID,
            provider,
            ...fields,
          })
          .onConflictDoUpdate({ target: connections.id, set: fields });
      }
    });
  } catch (e) {
    const pg = postgresError(e);
    if (pg?.code === "23505" && pg.message.includes("slug")) {
      throw new Error(
        `another workspace already uses the slug "${DEMO_WORKSPACE.slug}"; rename it to load the demo`,
        { cause: e },
      );
    }
    throw e;
  }
}

/**
 * Records the stream as synced, as a real sync does. `last_full_at` is set only by a load of the
 * whole year, and `backfilled_from` only moves back, so a partial reload never hides or fakes a
 * full load.
 */
async function recordSync(
  db: Connection,
  connectionId: string,
  stream: string,
  from: string,
  full: boolean,
) {
  const now = new Date();
  const lastFullAt = full ? now : null;
  await db.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
    tx
      .insert(syncState)
      .values({
        workspaceId: DEMO_WORKSPACE.id,
        connectionId,
        stream,
        backfilledFrom: from,
        lastSuccessAt: now,
        lastFullAt,
        status: "ok",
        consecutiveFailures: 0,
      })
      .onConflictDoUpdate({
        target: [syncState.workspaceId, syncState.connectionId, syncState.stream],
        set: {
          backfilledFrom: sql`least(${syncState.backfilledFrom}, excluded.backfilled_from)`,
          lastSuccessAt: now,
          ...(full ? { lastFullAt: now } : {}),
          status: "ok",
          consecutiveFailures: 0,
          updatedAt: now,
        },
      }),
  );
}

/** Whether every demo stream has been loaded over the whole demo year, start to end. */
export async function demoLoaded(db: Connection): Promise<boolean> {
  const [row] = await db.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(syncState)
      .where(
        and(
          eq(syncState.workspaceId, DEMO_WORKSPACE.id),
          isNotNull(syncState.lastFullAt),
          lte(syncState.backfilledFrom, DEMO_FROM),
        ),
      ),
  );
  if ((row?.n ?? 0) !== Object.keys(STREAMS).length) return false;
  // And its campaigns are efforts: a demo loaded before discovery, or whose discovery failed after
  // the streams were recorded, loads again (an effort link per discovered connection in reports).
  const linked = await db.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
    tx
      .selectDistinct({ id: connections.id, linked: effortLinks.connectionId })
      .from(connections)
      .leftJoin(
        effortLinks,
        and(
          eq(effortLinks.workspaceId, connections.workspaceId),
          eq(effortLinks.connectionId, connections.id),
        ),
      )
      .where(
        and(
          inArray(
            connections.id,
            DISCOVERED.map((p) => CONNECTIONS[p].id),
          ),
          eq(connections.inReports, true),
        ),
      ),
  );
  return linked.every((c) => c.linked !== null);
}

/** Calendar months from `from` to `to`, each clipped to the range. */
function monthWindows(from: string, to: string): { from: string; to: string }[] {
  const windows: { from: string; to: string }[] = [];
  let start = from;
  while (start <= to) {
    const [y, m] = start.split("-").map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const end = last < to ? last : to;
    windows.push({ from: start, to: end });
    start = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  }
  return windows;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}
