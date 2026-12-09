// GA4 streams into wh (ADR 0002). Field names follow the Data API's dimensions and metrics in
// camelCase. Rates stay out: engaged sessions and engagement seconds, never engagement rate.
import { decimalString } from "@backcast/connectors-sdk";
import { webKeyEventDaily, webSessionsDaily } from "@backcast/db";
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
