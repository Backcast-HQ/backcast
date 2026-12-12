// GA4 streams into wh (ADR 0002). Field names follow the Data API's dimensions and metrics in
// camelCase. Rates stay out: engaged sessions and engagement seconds, never engagement rate.
import { decimalString } from "@backcast/connectors-sdk";
import { webGeoDaily, webKeyEventDaily, webSessionsDaily } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();
/** A dimension value as GA4 reports it, "(not set)" included. */
const label = (max: number) => z.string().min(1).max(max);

/**
 * sessions_by_channel_daily: sessions per property day by sessionDefaultChannelGroup,
 * sessionSource and sessionMedium, keyed [channelGroup, source, medium].
 */
export const sessionsByChannelDaily = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  source: label(300),
  medium: label(300),
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  /** keyEvents: every key event together, fractional when a key event is counted by value. */
  keyEvents: decimalString,
  /** totalRevenue, in the property's currency; negative on a day refunds outweigh sales. */
  totalRevenue: decimalString,
  /** userEngagementDuration, in seconds. */
  userEngagementSeconds: count,
  currency: z.string().regex(/^[A-Z]{3}$/),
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
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      channelGroup: row.channelGroup,
      source: row.source,
      medium: row.medium,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      sessions: row.sessions,
      engagedSessions: row.engagedSessions,
      screenPageViews: row.screenPageViews,
      keyEvents: row.keyEvents,
      totalRevenue: row.totalRevenue,
      userEngagementSeconds: row.userEngagementSeconds,
      runId: ctx.runId,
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
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  keyEvents: decimalString,
  totalRevenue: decimalString,
  userEngagementSeconds: count,
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const ga4Geo = defineWhMapping({
  provider: "ga4",
  stream: "geo_daily",
  table: webGeoDaily,
  payload: geoDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      countryCode: known(row.countryId),
      // A region means nothing without its country; the connector already lands it so.
      region: known(row.countryId) === null ? null : known(row.region),
      channelGroup: row.channelGroup,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      sessions: row.sessions,
      engagedSessions: row.engagedSessions,
      screenPageViews: row.screenPageViews,
      keyEvents: row.keyEvents,
      totalRevenue: row.totalRevenue,
      userEngagementSeconds: row.userEngagementSeconds,
      runId: ctx.runId,
    },
  ],
});
