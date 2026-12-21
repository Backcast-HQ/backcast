// Campaign changes for Criteo (ADR 0053): the Marketing Solutions API has no change history the
// connector can read, so each ad set's activation status and cost controller (its bid strategy)
// are read every few hours from the ad set search as today's settings, and Backcast compares a
// day's with the day before's ("changed on or before"). Campaigns carry no status of their own,
// only a spend limit, so there are only ad set rows. No budget: an ad set's budget is in the
// advertiser's own currency, which the API doesn't say (a connection's currency is the one its
// reports are converted into), and a budget is never kept without its currency.
import { z } from "zod";
import { type CallContext, criteoCall } from "./client.ts";

/** settings_snapshot: an ad set's settings as read today, keyed [level, objectId]. */
export const settingsRow = z.object({
  date: z.iso.date(),
  level: z.enum(["campaign", "ad_group"]),
  objectId: z.string().min(1),
  campaignId: z.string().min(1),
  status: z.string().min(1).max(100).nullable(),
  dailyBudget: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  bidStrategy: z.string().min(1).max(100).nullable(),
});
export type SettingsRow = z.infer<typeof settingsRow>;

const id = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String);
const adSet = z.object({
  id,
  attributes: z.object({
    campaignId: id,
    schedule: z.object({ activationStatus: z.string().nullish() }).nullish(),
    bidding: z.object({ costController: z.string().nullish() }).nullish(),
  }),
});
const search = z.object({ data: z.array(z.unknown()).default([]) });

/** An ad set from the search as today's settings row; null for one without its ids. */
export function toAdSetSettings(raw: unknown, day: string): SettingsRow | null {
  const parsed = adSet.safeParse(raw);
  if (!parsed.success) return null;
  const s = parsed.data;
  return {
    date: day,
    level: "ad_group",
    objectId: s.id,
    campaignId: s.attributes.campaignId,
    status: s.attributes.schedule?.activationStatus || null,
    dailyBudget: null,
    currency: null,
    bidStrategy: s.attributes.bidding?.costController || null,
  };
}

/** Every ad set of the advertiser, from `POST /marketing-solutions/ad-sets/search`. */
export async function readAdSets(ctx: CallContext, advertiserId: string): Promise<unknown[]> {
  const body = await criteoCall(ctx, "/marketing-solutions/ad-sets/search", {
    filters: { advertiserIds: [advertiserId] },
  });
  return search.parse(body).data;
}
