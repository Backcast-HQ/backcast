// Discovery (ADR 0011): every platform campaign and flow with data becomes an effort, live and
// unassigned, linked to its object. Runs after a connection's sync, inside its sync job, which is
// a singleton per connection. Each link keeps its object's first and last day of data, so an
// effort linked across connections takes its dates from all of them.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  effortLinks,
  efforts,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  type EffortChannel,
  type EffortObjectType,
  type ScopedTx,
} from "@backcast/db";
import { and, eq, gte, inArray, max, min, sql } from "drizzle-orm";

/** A campaign or flow that has rows in the warehouse, with its first and last day of data. */
export interface PlatformObject {
  objectType: EffortObjectType;
  externalId: string;
  name: string;
  channel: EffortChannel;
  firstDay: string;
  lastDay: string;
}

/**
 * An object with no data on this many days in a row, up to the last complete day, is treated as
 * finished, and its effort gets an end date. Platforms disagree on what "ended" means; days
 * without delivery don't.
 */
export const ENDED_AFTER_DAYS = 7;

/**
 * Days a routine sync can rewrite (the trailing two-month restatement window, and some): a
 * discovery after one reads only these, and keeps what it already knew about earlier days.
 */
export const RECENT_DAYS = 62;

const PAID: Readonly<Record<string, EffortChannel>> = {
  "google-ads": "paid_search",
  "meta-ads": "paid_social",
  "tiktok-ads": "paid_social",
  "linkedin-ads": "paid_social",
  "microsoft-ads": "paid_search",
  // Sponsored Products: keyword ads in Amazon's search.
  "amazon-ads": "paid_search",
  "pinterest-ads": "paid_social",
  "snapchat-ads": "paid_social",
  "reddit-ads": "paid_social",
  // Programmatic display, video and CTV. No channel names it yet; this line moves it to one.
  choozle: "other",
  // Retargeting and display; no channel names it yet, as for Choozle.
  criteo: "other",
  adroll: "other",
  // Streaming TV; no channel names it yet, as for Choozle.
  mntn: "other",
};

/** Klaviyo's send channels, as the warehouse stores them; one we don't know yet is "other". */
function messageChannel(sendChannel: string): EffortChannel {
  if (sendChannel === "email") return "email";
  if (sendChannel === "sms") return "sms";
  if (sendChannel === "mobile_push" || sendChannel === "push") return "push";
  return "other";
}

const byKey = (a: PlatformObject, b: PlatformObject) =>
  a.objectType === b.objectType
    ? a.externalId < b.externalId
      ? -1
      : a.externalId > b.externalId
        ? 1
        : 0
    : a.objectType < b.objectType
      ? -1
      : 1;

/** The email platforms whose sends land in the email tables. */
const EMAIL_PROVIDERS: ReadonlySet<string> = new Set([
  "klaviyo",
  "hubspot",
  "mailchimp",
  "omnisend",
  "attentive",
]);

/**
 * The connection's campaigns and flows with at least one day of data, from `since` on when it's
 * given, in a stable order (so concurrent runs take row locks in the same order).
 */
export async function platformObjects(
  tx: ScopedTx,
  connection: { id: string; provider: string },
  since?: string,
): Promise<PlatformObject[]> {
  const paid = PAID[connection.provider];
  if (paid) {
    const rows = await tx
      .select({
        externalId: adCampaigns.campaignId,
        name: adCampaigns.name,
        firstDay: min(adCampaignDaily.date),
        lastDay: max(adCampaignDaily.date),
      })
      .from(adCampaigns)
      .innerJoin(
        adCampaignDaily,
        and(
          eq(adCampaignDaily.workspaceId, adCampaigns.workspaceId),
          eq(adCampaignDaily.connectionId, adCampaigns.connectionId),
          eq(adCampaignDaily.campaignId, adCampaigns.campaignId),
          since ? gte(adCampaignDaily.date, since) : undefined,
        ),
      )
      .where(eq(adCampaigns.connectionId, connection.id))
      .groupBy(adCampaigns.campaignId, adCampaigns.name);
    return rows
      .flatMap((r) =>
        r.firstDay && r.lastDay
          ? [
              {
                objectType: "ad_campaign" as const,
                externalId: r.externalId,
                name: r.name,
                channel: paid,
                firstDay: r.firstDay,
                lastDay: r.lastDay,
              },
            ]
          : [],
      )
      .sort(byKey);
  }
  // Klaviyo's campaigns and flows, HubSpot's marketing emails and Mailchimp's campaigns as
  // campaigns (ADR 0026), Omnisend's campaigns and automations as campaigns and flows, and
  // Attentive's one-time and automated messages as campaigns and flows (ADR 0055).
  if (!EMAIL_PROVIDERS.has(connection.provider)) return [];
  // One row per object and send channel, with how many it sent there.
  const campaigns = await tx
    .select({
      externalId: emailCampaigns.campaignId,
      name: emailCampaigns.name,
      sendChannel: emailCampaignDaily.sendChannel,
      firstDay: min(emailCampaignDaily.date),
      lastDay: max(emailCampaignDaily.date),
      sent: sql<string>`sum(${emailCampaignDaily.recipients})::text`,
    })
    .from(emailCampaigns)
    .innerJoin(
      emailCampaignDaily,
      and(
        eq(emailCampaignDaily.workspaceId, emailCampaigns.workspaceId),
        eq(emailCampaignDaily.connectionId, emailCampaigns.connectionId),
        eq(emailCampaignDaily.campaignId, emailCampaigns.campaignId),
        since ? gte(emailCampaignDaily.date, since) : undefined,
      ),
    )
    .where(eq(emailCampaigns.connectionId, connection.id))
    .groupBy(emailCampaigns.campaignId, emailCampaigns.name, emailCampaignDaily.sendChannel);
  const flows = await tx
    .select({
      externalId: emailFlows.flowId,
      name: emailFlows.name,
      sendChannel: emailFlowDaily.sendChannel,
      firstDay: min(emailFlowDaily.date),
      lastDay: max(emailFlowDaily.date),
      sent: sql<string>`sum(${emailFlowDaily.recipients})::text`,
    })
    .from(emailFlows)
    .innerJoin(
      emailFlowDaily,
      and(
        eq(emailFlowDaily.workspaceId, emailFlows.workspaceId),
        eq(emailFlowDaily.connectionId, emailFlows.connectionId),
        eq(emailFlowDaily.flowId, emailFlows.flowId),
        since ? gte(emailFlowDaily.date, since) : undefined,
      ),
    )
    .where(eq(emailFlows.connectionId, connection.id))
    .groupBy(emailFlows.flowId, emailFlows.name, emailFlowDaily.sendChannel);

  const merged = new Map<string, PlatformObject & { sent: bigint }>();
  const add = (objectType: EffortObjectType) => (r: (typeof campaigns)[number]) => {
    if (!r.firstDay || !r.lastDay) return;
    const k = `${objectType}\u0000${r.externalId}`;
    const sent = BigInt(r.sent);
    const seen = merged.get(k);
    if (!seen) {
      merged.set(k, {
        objectType,
        externalId: r.externalId,
        name: r.name,
        channel: messageChannel(r.sendChannel),
        firstDay: r.firstDay,
        lastDay: r.lastDay,
        sent,
      });
      return;
    }
    // Sent on several channels: it takes the one it sent most on, and spans all of them.
    if (sent > seen.sent) {
      seen.channel = messageChannel(r.sendChannel);
      seen.sent = sent;
    }
    if (r.firstDay < seen.firstDay) seen.firstDay = r.firstDay;
    if (r.lastDay > seen.lastDay) seen.lastDay = r.lastDay;
  };
  campaigns.forEach(add("email_campaign"));
  flows.forEach(add("email_flow"));
  return [...merged.values()].map(({ sent: _sent, ...o }) => o).sort(byKey);
}

/** The latest and earliest of some days, or null for none. */
const latest = (days: readonly string[]) =>
  days.reduce<string | null>((a, d) => (a === null || d > a ? d : a), null);
const earliest = (days: readonly string[]) =>
  days.reduce<string | null>((a, d) => (a === null || d < a ? d : a), null);

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * An object's end date: its last day of data, once the ENDED_AFTER_DAYS days after it up to
 * `through` (the last complete day) have had none; else none, it's still running.
 */
export function endOf(lastDay: string, through: string): string | null {
  return lastDay <= addDays(through, -ENDED_AFTER_DAYS) ? lastDay : null;
}

/**
 * An effort's dates from its links' days of data: the earliest start and the latest end, open while
 * any link is still running. Null when no link has days yet.
 */
export function datesFromLinks(
  links: readonly { firstDay: string | null; lastDay: string | null }[],
  through: string,
): { startsOn: string | null; endsOn: string | null } | null {
  const known = links.flatMap((l) =>
    l.firstDay && l.lastDay ? [{ firstDay: l.firstDay, lastDay: l.lastDay }] : [],
  );
  if (known.length === 0) return null;
  const ends = known.map((l) => endOf(l.lastDay, through));
  return {
    startsOn: earliest(known.map((l) => l.firstDay)),
    endsOn: ends.some((d) => d === null) ? null : latest(ends.filter((d) => d !== null)),
  };
}

export interface DiscoveryResult {
  created: number;
  refreshed: number;
}

export interface DiscoveryOptions {
  /** The last complete day: objects quiet for a week up to it get an end date. */
  through: string;
  /**
   * Read only data from this day on, when the sync rewrote nothing earlier. Ignored for a
   * connection with no links yet, whose whole history is read once.
   */
  since?: string;
}

/**
 * Creates an effort for each of the connection's objects with data and no link yet, and refreshes
 * the discovered efforts linked to it: the name follows the platform until a person edits it, and
 * the dates follow the data, across every link, until a person sets them. Names are stored as
 * plain text; they're data, never instructions.
 */
export async function discoverEfforts(
  tx: ScopedTx,
  connection: { workspaceId: string; brandId: string; id: string; provider: string },
  options: DiscoveryOptions,
): Promise<DiscoveryResult> {
  const linked = await tx
    .select({
      objectType: effortLinks.objectType,
      externalId: effortLinks.externalId,
      effortId: effortLinks.effortId,
      firstDay: effortLinks.firstDay,
      lastDay: effortLinks.lastDay,
    })
    .from(effortLinks)
    .where(eq(effortLinks.connectionId, connection.id));
  const since = linked.length > 0 ? options.since : undefined;
  const objects = await platformObjects(tx, connection, since);
  if (objects.length === 0) return { created: 0, refreshed: 0 };
  const key = (o: { objectType: string; externalId: string }) =>
    `${o.objectType}\u0000${o.externalId}`;
  const linkedBy = new Map(linked.map((l) => [key(l), l]));

  let created = 0;
  const touched = new Set<string>();
  for (const o of objects) {
    const link = linkedBy.get(key(o));
    if (link) {
      // A partial read only widens what's known; a full one replaces it.
      const firstDay =
        since && link.firstDay ? (earliest([link.firstDay, o.firstDay]) ?? o.firstDay) : o.firstDay;
      const lastDay =
        since && link.lastDay ? (latest([link.lastDay, o.lastDay]) ?? o.lastDay) : o.lastDay;
      if (firstDay !== link.firstDay || lastDay !== link.lastDay) {
        await tx
          .update(effortLinks)
          .set({ firstDay, lastDay })
          .where(
            and(
              eq(effortLinks.connectionId, connection.id),
              eq(effortLinks.objectType, o.objectType),
              eq(effortLinks.externalId, o.externalId),
            ),
          );
      }
      touched.add(link.effortId);
      continue;
    }
    const id = randomUUID();
    await tx.insert(efforts).values({
      workspaceId: connection.workspaceId,
      id,
      brandId: connection.brandId,
      name: o.name.slice(0, 500) || o.externalId,
      channel: o.channel,
      origin: "discovered",
      startsOn: o.firstDay,
      endsOn: endOf(o.lastDay, options.through),
    });
    // The link's unique key keeps an object in one effort. If another run linked it first, the
    // effort just made is removed in the same transaction, so none is ever left without a link.
    const inserted = await tx
      .insert(effortLinks)
      .values({
        workspaceId: connection.workspaceId,
        brandId: connection.brandId,
        connectionId: connection.id,
        objectType: o.objectType,
        externalId: o.externalId,
        effortId: id,
        firstDay: o.firstDay,
        lastDay: o.lastDay,
      })
      .onConflictDoNothing()
      .returning({ effortId: effortLinks.effortId });
    if (inserted.length === 0) {
      await tx.delete(efforts).where(eq(efforts.id, id));
    } else {
      created += 1;
    }
  }

  const names = new Map(objects.map((o) => [key(o), o]));
  const refreshed = await refreshLinked(tx, [...touched], names, options.through);
  return { created, refreshed };
}

/**
 * Follows the platform's name (an effort with one link only) and the data's dates (from all its
 * links, on every connection) on efforts nobody has edited, made by hand or discovered: a manual
 * effort's name is always a person's, and its dates are until it holds campaigns.
 */
async function refreshLinked(
  tx: ScopedTx,
  ids: readonly string[],
  objects: ReadonlyMap<string, PlatformObject>,
  through: string,
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await tx
    .select({
      id: efforts.id,
      name: efforts.name,
      nameEdited: efforts.nameEdited,
      merged: efforts.merged,
      datesEdited: efforts.datesEdited,
      startsOn: efforts.startsOn,
      endsOn: efforts.endsOn,
    })
    .from(efforts)
    .where(inArray(efforts.id, [...ids]));
  if (rows.length === 0) return 0;
  const links = await tx
    .select({
      effortId: effortLinks.effortId,
      objectType: effortLinks.objectType,
      externalId: effortLinks.externalId,
      firstDay: effortLinks.firstDay,
      lastDay: effortLinks.lastDay,
    })
    .from(effortLinks)
    .where(
      inArray(
        effortLinks.effortId,
        rows.map((r) => r.id),
      ),
    );
  const linksOf = new Map<string, (typeof links)[number][]>();
  for (const l of links) linksOf.set(l.effortId, [...(linksOf.get(l.effortId) ?? []), l]);

  let refreshed = 0;
  for (const e of rows) {
    const mine = linksOf.get(e.id) ?? [];
    if (mine.length === 0) continue;
    const next: Partial<typeof efforts.$inferInsert> = {};
    // A merged effort keeps its own name: there's no one platform name to follow, even once it's
    // down to one campaign (a removed connection can leave it so).
    const [only] = mine;
    const object =
      only && mine.length === 1 && !e.merged
        ? objects.get(`${only.objectType}\u0000${only.externalId}`)
        : undefined;
    if (!e.nameEdited && object) {
      const name = object.name.slice(0, 500) || object.externalId;
      if (name !== e.name) next.name = name;
    }
    const dates = e.datesEdited ? null : datesFromLinks(mine, through);
    if (dates) {
      if (dates.startsOn !== e.startsOn) next.startsOn = dates.startsOn;
      if (dates.endsOn !== e.endsOn) next.endsOn = dates.endsOn;
    }
    if (Object.keys(next).length === 0) continue;
    await tx
      .update(efforts)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(efforts.id, e.id));
    refreshed += 1;
  }
  return refreshed;
}
