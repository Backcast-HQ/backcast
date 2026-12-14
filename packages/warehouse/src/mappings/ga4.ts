// GA4 streams into wh (ADR 0002, 0031, 0033). Field names follow the Data API's dimensions and
// metrics in camelCase. Rates stay out: engaged sessions and engagement seconds, never engagement
// rate or bounce rate.
import { decimalString } from "@backcast/connectors-sdk";
import {
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webGeoDaily,
  webItemDaily,
  webKeyEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webSessionsDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();
/** A dimension value as GA4 reports it, "(not set)" included. */
const label = (max: number) => z.string().min(1).max(max);
/** A page path without a query string or fragment, or a folded tail's "(other)". */
const path = z
  .string()
  .min(1)
  .max(500)
  .regex(/^[^?#]*$/);

/** The base report's measures (ADR 0033), on the base stream and every re-cut that has them all. */
const baseMeasures = {
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  /** keyEvents: every key event together, fractional when a key event is counted by value. */
  keyEvents: decimalString,
  /** totalRevenue, in the property's currency; negative on a day refunds outweigh sales. */
  totalRevenue: decimalString,
  /** userEngagementDuration, in seconds. */
  userEngagementSeconds: count,
  /** newUsers: first visits. */
  newUsers: count,
  eventCount: count,
  addToCarts: count,
  checkouts: count,
  /** ecommercePurchases. */
  purchases: count,
  /** purchaseRevenue, in the property's currency. */
  purchaseRevenue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
};
type BaseMeasures = { [K in keyof typeof baseMeasures]: z.infer<(typeof baseMeasures)[K]> };

/**
 * The base and geography streams landed rows without the funnel before ADR 0033, and raw keeps
 * them for replay: such a row maps to null funnel columns, no data, never 0.
 */
const olderMeasures = {
  ...baseMeasures,
  newUsers: count.optional(),
  eventCount: count.optional(),
  addToCarts: count.optional(),
  checkouts: count.optional(),
  purchases: count.optional(),
  purchaseRevenue: decimalString.optional(),
};
type OlderMeasures = z.infer<z.ZodObject<typeof olderMeasures>>;

/** The wh columns every base measure row has, with the row's context. */
function sharedColumns(row: OlderMeasures, ctx: MapContext) {
  return {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    sourceTz: ctx.sourceTz,
    runId: ctx.runId,
    currency: row.currency,
    sessions: row.sessions,
    engagedSessions: row.engagedSessions,
    screenPageViews: row.screenPageViews,
    keyEvents: row.keyEvents,
    totalRevenue: row.totalRevenue,
    userEngagementSeconds: row.userEngagementSeconds,
  };
}

/** A base or geography row's columns: the funnel null where the row predates it. */
function olderColumns(row: OlderMeasures, ctx: MapContext) {
  return {
    ...sharedColumns(row, ctx),
    newUsers: row.newUsers ?? null,
    eventCount: row.eventCount ?? null,
    addToCarts: row.addToCarts ?? null,
    checkouts: row.checkouts ?? null,
    purchases: row.purchases ?? null,
    purchaseRevenue: row.purchaseRevenue ?? null,
  };
}

/** A re-cut row's columns: every base measure. */
function measureColumns(row: BaseMeasures, ctx: MapContext) {
  return {
    ...sharedColumns(row, ctx),
    newUsers: row.newUsers,
    eventCount: row.eventCount,
    addToCarts: row.addToCarts,
    checkouts: row.checkouts,
    purchases: row.purchases,
    purchaseRevenue: row.purchaseRevenue,
  };
}

/**
 * sessions_by_channel_daily: sessions per property day by sessionDefaultChannelGroup,
 * sessionSource and sessionMedium, keyed [channelGroup, source, medium].
 */
export const sessionsByChannelDaily = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  source: label(300),
  medium: label(300),
  ...olderMeasures,
  /** eventValue: the sum of every event's `value` parameter, in the property's currency. */
  eventValue: decimalString.optional(),
});

/** key_events_daily: keyEvents per day by channel group and eventName, keyed [channelGroup, eventName]. */
export const keyEventsDaily = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  eventName: label(100),
  keyEvents: decimalString,
});

export const ga4Sessions = defineWhMapping({
  provider: "ga4",
  stream: "sessions_by_channel_daily",
  table: webSessionsDaily,
  payload: sessionsByChannelDaily,
  map: (row, ctx) => [
    {
      ...olderColumns(row, ctx),
      date: row.date,
      channelGroup: row.channelGroup,
      source: row.source,
      medium: row.medium,
      eventValue: row.eventValue ?? null,
    },
  ],
});

export const ga4KeyEvents = defineWhMapping({
  provider: "ga4",
  stream: "key_events_daily",
  table: webKeyEventDaily,
  payload: keyEventsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      channelGroup: row.channelGroup,
      eventName: row.eventName,
      sourceTz: ctx.sourceTz,
      keyEvents: row.keyEvents,
      runId: ctx.runId,
    },
  ],
});

/** GA4's "(not set)", or nothing at all: an unknown place, stored as null (ADR 0031). */
const known = (value: string): string | null =>
  value === "(not set)" || value.trim() === "" ? null : value;

/**
 * geo_daily: sessions per property day by countryId, region and channel group, keyed
 * [countryId, region, channelGroup]. A re-cut of sessions_by_channel_daily (ADR 0031): the same
 * measures, read only when a query asks for a place. Both places are as GA4 reports them, "(not
 * set)" included; the mapping stores that as null.
 */
export const geoDaily = z.object({
  date: z.iso.date(),
  /** ISO 3166-1 alpha-2, or "(not set)". */
  countryId: z.union([z.string().regex(/^[A-Z]{2}$/), z.literal("(not set)")]),
  /** An English subdivision name ("California"), or "(not set)". */
  region: label(200),
  channelGroup: label(100),
  ...olderMeasures,
});

export const ga4Geo = defineWhMapping({
  provider: "ga4",
  stream: "geo_daily",
  table: webGeoDaily,
  payload: geoDaily,
  map: (row, ctx) => [
    {
      ...olderColumns(row, ctx),
      date: row.date,
      countryCode: known(row.countryId),
      // A region means nothing without its country; the connector already lands it so.
      region: known(row.countryId) === null ? null : known(row.region),
      channelGroup: row.channelGroup,
    },
  ],
});

/**
 * campaign_daily: sessions per day by sessionCampaignName, sessionCampaignId, source, medium and
 * channel group (ADR 0033), keyed on all five. A re-cut of sessions_by_channel_daily.
 */
export const campaignDaily = z.object({
  date: z.iso.date(),
  campaignName: label(500),
  campaignId: label(100),
  source: label(300),
  medium: label(300),
  channelGroup: label(100),
  ...baseMeasures,
});

export const ga4Campaigns = defineWhMapping({
  provider: "ga4",
  stream: "campaign_daily",
  table: webCampaignDaily,
  payload: campaignDaily,
  map: (row, ctx) => [
    {
      ...measureColumns(row, ctx),
      date: row.date,
      campaignName: row.campaignName,
      campaignId: row.campaignId,
      source: row.source,
      medium: row.medium,
      channelGroup: row.channelGroup,
    },
  ],
});

/**
 * device_daily: sessions per day by deviceCategory, newVsReturning and channel group (ADR 0033).
 * A re-cut of sessions_by_channel_daily.
 */
export const deviceDaily = z.object({
  date: z.iso.date(),
  deviceCategory: label(50),
  newVsReturning: label(50),
  channelGroup: label(100),
  ...baseMeasures,
});

export const ga4Devices = defineWhMapping({
  provider: "ga4",
  stream: "device_daily",
  table: webDeviceDaily,
  payload: deviceDaily,
  map: (row, ctx) => [
    {
      ...measureColumns(row, ctx),
      date: row.date,
      deviceCategory: row.deviceCategory,
      newVsReturning: row.newVsReturning,
      channelGroup: row.channelGroup,
    },
  ],
});

/**
 * landing_page_daily: sessions per day by landingPage and channel group (ADR 0033), capped per
 * day, the tail folded into '(other)'. A re-cut of sessions_by_channel_daily.
 */
export const landingPageDaily = z.object({
  date: z.iso.date(),
  landingPage: path,
  folded: z.boolean(),
  channelGroup: label(100),
  ...baseMeasures,
});

export const ga4LandingPages = defineWhMapping({
  provider: "ga4",
  stream: "landing_page_daily",
  table: webLandingPageDaily,
  payload: landingPageDaily.refine((r) => r.folded === (r.landingPage === "(other)"), {
    message: "the folded row, and only it, is (other)",
  }),
  map: (row, ctx) => [
    {
      ...measureColumns(row, ctx),
      date: row.date,
      landingPage: row.landingPage,
      folded: row.folded,
      channelGroup: row.channelGroup,
    },
  ],
});

/**
 * page_daily: page views and the events on each page per day by pagePath and channel group
 * (ADR 0033), capped per day like landing pages.
 */
export const pageDaily = z.object({
  date: z.iso.date(),
  pagePath: path,
  folded: z.boolean(),
  channelGroup: label(100),
  screenPageViews: count,
  eventCount: count,
  keyEvents: decimalString,
  userEngagementSeconds: count,
});

export const ga4Pages = defineWhMapping({
  provider: "ga4",
  stream: "page_daily",
  table: webPageDaily,
  payload: pageDaily.refine((r) => r.folded === (r.pagePath === "(other)"), {
    message: "the folded row, and only it, is (other)",
  }),
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      pagePath: row.pagePath,
      folded: row.folded,
      channelGroup: row.channelGroup,
      sourceTz: ctx.sourceTz,
      screenPageViews: row.screenPageViews,
      eventCount: row.eventCount,
      keyEvents: row.keyEvents,
      userEngagementSeconds: row.userEngagementSeconds,
      runId: ctx.runId,
    },
  ],
});

/** events_daily: every event per day by eventName and channel group (ADR 0033). */
export const eventsDaily = z.object({
  date: z.iso.date(),
  eventName: label(100),
  channelGroup: label(100),
  eventCount: count,
  keyEvents: decimalString,
  /** The sum of the events' `value` parameter, in the property's currency. */
  eventValue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const ga4Events = defineWhMapping({
  provider: "ga4",
  stream: "events_daily",
  table: webEventDaily,
  payload: eventsDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      eventName: row.eventName,
      channelGroup: row.channelGroup,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      eventCount: row.eventCount,
      keyEvents: row.keyEvents,
      eventValue: row.eventValue,
      runId: ctx.runId,
    },
  ],
});

/**
 * items_daily: GA4's item-scoped ecommerce per day by item id, name, brand and category (ADR 0033),
 * capped per day, the tail folded into one row with every key '(other)'. Its own grain: never a
 * re-cut of the sessions streams.
 */
export const itemsDaily = z.object({
  date: z.iso.date(),
  itemId: label(100),
  itemName: label(500),
  itemBrand: label(200),
  itemCategory: label(200),
  folded: z.boolean(),
  itemsViewed: count,
  itemsAddedToCart: count,
  itemsCheckedOut: count,
  itemsPurchased: count,
  /** itemRevenue, in the property's currency. */
  itemRevenue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const ga4Items = defineWhMapping({
  provider: "ga4",
  stream: "items_daily",
  table: webItemDaily,
  payload: itemsDaily.refine((r) => r.folded === (r.itemId === "(other)"), {
    message: "the folded row, and only it, is (other)",
  }),
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      itemId: row.itemId,
      itemName: row.itemName,
      itemBrand: row.itemBrand,
      itemCategory: row.itemCategory,
      folded: row.folded,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      itemsViewed: row.itemsViewed,
      itemsAddedToCart: row.itemsAddedToCart,
      itemsCheckedOut: row.itemsCheckedOut,
      itemsPurchased: row.itemsPurchased,
      itemRevenue: row.itemRevenue,
      runId: ctx.runId,
    },
  ],
});

/** The connector's channel group for the whole property's users row; null in wh. */
const ALL_CHANNELS = "(all)";

/**
 * users_daily, users_weekly, users_monthly: GA4's distinct users for a whole day, ISO week (dated
 * its Monday) or month (dated the 1st), by channel group and for the whole property (ADR 0033).
 */
export const usersByPeriod = z.object({
  date: z.iso.date(),
  /** A GA4 channel group, or "(all)" for the whole property. */
  channelGroup: label(100),
  activeUsers: count,
  totalUsers: count,
  returningUsers: count,
});

const usersMapping = <T extends typeof webUsersDaily>(stream: string, table: T) =>
  defineWhMapping({
    provider: "ga4",
    stream,
    table,
    payload: usersByPeriod.refine((r) => r.returningUsers <= r.activeUsers, {
      message: "returning users are some of the users",
    }),
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        date: row.date,
        channelGroup: row.channelGroup === ALL_CHANNELS ? null : row.channelGroup,
        sourceTz: ctx.sourceTz,
        activeUsers: row.activeUsers,
        totalUsers: row.totalUsers,
        returningUsers: row.returningUsers,
        runId: ctx.runId,
      },
    ],
  });

export const ga4UsersDaily = usersMapping("users_daily", webUsersDaily);
export const ga4UsersWeekly = usersMapping("users_weekly", webUsersWeekly);
export const ga4UsersMonthly = usersMapping("users_monthly", webUsersMonthly);
