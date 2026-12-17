// AdRoll's GraphQL reporting API: the advertisables a person reaches, an advertisable's campaigns
// and currency, and each campaign's metrics by date. `metrics(start, end)` covers [start, end):
// the end day is left out, so a span asks for the day after its last. Days are UTC days (the only
// zone AdRoll's reference names for its date ranges), and amounts are asked for in the
// advertisable's own currency, so they're stored as AdRoll keeps them.

import { addDays, type DateWindow, daysBetween } from "@backcast/connectors-sdk";
import { z } from "zod";
import { type CallContext, reportingQuery } from "./client.ts";

/** Each metrics request spans at most this many days. */
export const MAX_DAYS_PER_REQUEST = 31;
/** Campaigns per `byEIDs` query. */
export const CAMPAIGNS_PER_QUERY = 50;

/** The window cut into spans of at most 31 days, both ends included. */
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

const currency = z.string().regex(/^[A-Z]{3}$/);

const advertisableSummary = z.object({
  eid: z.string().min(1),
  name: z.string().nullish(),
  currency: currency.nullish(),
});
export type AdvertisableSummary = z.infer<typeof advertisableSummary>;

export const FOR_USER_QUERY = `query Advertisables {
  advertisable {
    forUser { eid name currency }
  }
}`;

/** Every advertisable the signed-in person reaches, with its name and currency. */
export async function listAdvertisables(ctx: CallContext): Promise<AdvertisableSummary[]> {
  const data = z
    .object({
      advertisable: z.object({ forUser: z.array(advertisableSummary).nullish() }).nullish(),
    })
    .parse(await reportingQuery(ctx, FOR_USER_QUERY, {}));
  return data.advertisable?.forUser ?? [];
}

const campaignSummary = z.object({ eid: z.string().min(1), name: z.string().nullish() });
const advertisableDetail = advertisableSummary.extend({
  campaigns: z.array(campaignSummary).nullish(),
});
export type AdvertisableDetail = z.infer<typeof advertisableDetail>;

export const ADVERTISABLE_QUERY = `query Advertisable($advertisable: String!) {
  advertisable {
    byEID(advertisable: $advertisable) { eid name currency campaigns { eid name } }
  }
}`;

/** One advertisable with its currency and campaigns, or null when the person can't reach it. */
export async function advertisableByEid(
  ctx: CallContext,
  eid: string,
): Promise<AdvertisableDetail | null> {
  const data = z
    .object({ advertisable: z.object({ byEID: advertisableDetail.nullish() }).nullish() })
    .parse(await reportingQuery(ctx, ADVERTISABLE_QUERY, { advertisable: eid }));
  return data.advertisable?.byEID ?? null;
}

/** The metrics read by date. Ratios AdRoll also offers are derived, never read. */
export const DATE_FIELDS = [
  "date",
  "impressions",
  "clicks",
  "cost",
  "viewThroughs",
  "clickThroughs",
  "viewRevenue",
  "clickRevenue",
] as const;

export const METRICS_QUERY = `query CampaignMetrics($eids: [String!]!, $start: Date!, $end: Date!, $currency: String!) {
  campaign {
    byEIDs(eids: $eids) {
      eid
      metrics(start: $start, end: $end, currency: $currency) {
        byDate { ${DATE_FIELDS.join(" ")} }
      }
    }
  }
}`;

/** AdRoll's `Decimal`: a JSON number or a string of digits. */
const cell = z.union([z.string(), z.number()]).nullish();
const dateRow = z.record(z.string(), cell);
export type Cell = z.infer<typeof cell>;

const metricsReply = z.object({
  campaign: z
    .object({
      byEIDs: z
        .array(
          z
            .object({
              eid: z.string().min(1),
              metrics: z.object({ byDate: z.array(dateRow).nullish() }).nullish(),
            })
            .nullable(),
        )
        .nullish(),
    })
    .nullish(),
});

/** One campaign's day: its id, the day and its metrics by AdRoll's name. */
export interface DayRecord {
  campaignId: string;
  date: string;
  metrics: Record<string, Cell>;
}

/** The variables for one span and batch: the end is the day after the span's last. */
export function metricsVariables(
  eids: readonly string[],
  span: DateWindow,
  currencyCode: string,
): Record<string, unknown> {
  return { eids: [...eids], start: span.from, end: addDays(span.to, 1), currency: currencyCode };
}

/** Every campaign-day in one metrics reply, inside the span asked for. */
export function dayRecords(data: unknown, span: DateWindow): DayRecord[] {
  const out: DayRecord[] = [];
  for (const campaign of metricsReply.parse(data).campaign?.byEIDs ?? []) {
    if (!campaign) continue; // A campaign AdRoll couldn't load: its other days still count.
    for (const row of campaign.metrics?.byDate ?? []) {
      const day = row.date === null || row.date === undefined ? "" : String(row.date).trim();
      // A day as "2026-11-10", or with a time after it.
      if (!/^\d{4}-\d{2}-\d{2}/.test(day)) throw new Error(`AdRoll metrics day: ${day}`);
      const date = day.slice(0, 10);
      if (daysBetween(span.from, date) < 0 || daysBetween(date, span.to) < 0) continue;
      out.push({ campaignId: campaign.eid, date, metrics: row });
    }
  }
  return out;
}

/** Every campaign-day over a window, span by span and batch by batch. */
export async function readMetrics(
  ctx: CallContext,
  campaignIds: readonly string[],
  window: DateWindow,
  currencyCode: string,
): Promise<DayRecord[]> {
  const out: DayRecord[] = [];
  for (const span of spans(window)) {
    for (let i = 0; i < campaignIds.length; i += CAMPAIGNS_PER_QUERY) {
      const eids = campaignIds.slice(i, i + CAMPAIGNS_PER_QUERY);
      const data = await reportingQuery(
        ctx,
        METRICS_QUERY,
        metricsVariables(eids, span, currencyCode),
      );
      out.push(...dayRecords(data, span));
    }
  }
  return out;
}
