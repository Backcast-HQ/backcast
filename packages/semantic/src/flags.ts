// Timeline flags for a query (ADR 0053): dated markers beside a time series. A flag belongs to its
// source (ADR 0042), so a query gets the flags of the connections its metrics read, and never
// another source's; the brand's notes come with every query. Who is reading decides which notes
// come back, here and nowhere else: a reader outside the team only ever gets shared notes, as with
// targets. Names and note text are data, carried as they are, never instructions.
import { MAX_QUERY_FLAGS, type ChangeKind, type FlagKind, type QueryFlag } from "@backcast/core";
import {
  adCampaigns,
  adChangeEvents,
  adDaily,
  adGroups,
  ads,
  brands,
  connections,
  effortLinks,
  efforts,
  listBrandNotes,
  socialPosts,
  syncState,
  type ScopedTx,
} from "@backcast/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { TargetReader } from "./targets.ts";

/** A connection a query's metrics read: its id and provider. */
export interface FlagConnection {
  id: string;
  provider: string;
}

export interface FlagQuery {
  brandId: string;
  from: string;
  to: string;
  /** `true` for every kind, or the kinds asked for. */
  kinds: true | readonly FlagKind[];
  /** The sources the metrics read: providers (`meta-ads`), or a sheet's connection id. */
  sources: readonly string[];
  /** A `platform` and a `connection` filter's values, which narrow the connections the same way. */
  platforms?: readonly (string | null)[] | undefined;
  connectionIds?: readonly (string | null)[] | undefined;
  reader: TargetReader;
  /**
   * The last day the answer is complete through: an ad's last day with impressions is a "creative
   * stopped" flag only once 7 days with none have followed it by then. Default: `to`.
   */
  completeThrough?: string | undefined;
}

/** Days with no impressions after an ad's last, before it counts as stopped (ADR 0053). */
export const STOPPED_AFTER_DAYS = 7;

/** The brand's connections in reports of the sources asked for, narrowed by the filters. */
export async function flagConnections(
  tx: ScopedTx,
  q: Pick<FlagQuery, "brandId" | "sources" | "platforms" | "connectionIds">,
): Promise<FlagConnection[]> {
  if (q.sources.length === 0) return [];
  const rows = await tx
    .select({ id: connections.id, provider: connections.provider })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, q.brandId),
        eq(connections.inReports, true),
        sql`${connections.removedAt} is null`,
      ),
    );
  const sources = new Set(q.sources.map((s) => s.toLowerCase()));
  const platforms = q.platforms ? new Set(q.platforms) : null;
  const ids = q.connectionIds ? new Set(q.connectionIds.map((v) => v?.toLowerCase())) : null;
  return rows.filter(
    (c) =>
      (sources.has(c.provider) || sources.has(c.id.toLowerCase())) &&
      (!platforms || platforms.has(c.provider)) &&
      (!ids || ids.has(c.id.toLowerCase())),
  );
}

/** Every flag source, each reading the connections it applies to. */
type FlagReader = (
  tx: ScopedTx,
  q: FlagQuery,
  read: readonly FlagConnection[],
) => Promise<QueryFlag[]>;

const providerOf = (read: readonly FlagConnection[]) =>
  new Map(read.map((c) => [c.id, c.provider]));

/** The brand's notes: on every chart, and scoped to a connection read. Shared only, for a reader outside the team. */
const noteFlags: FlagReader = async (tx, q, read) => {
  const notes = await listBrandNotes(tx, q.brandId, {
    from: q.from,
    to: q.to,
    sharedOnly: q.reader !== "internal",
    connections: read.map((c) => c.id),
  });
  const provider = providerOf(read);
  return notes.map((n) => ({
    kind: "note",
    date: n.date,
    through: n.through,
    label: n.text,
    source: n.connectionId ? (provider.get(n.connectionId) ?? null) : null,
    connection_id: n.connectionId,
    object: n.campaignId ? { level: "campaign", id: n.campaignId, name: null } : null,
    note: { id: n.id, shared: n.shared },
  }));
};

/** Efforts' first and last days (ADR 0011), for active efforts with a link to a connection read. */
const effortFlags: FlagReader = async (tx, q, read) => {
  if (read.length === 0) return [];
  const rows = await tx
    .selectDistinct({
      id: efforts.id,
      name: efforts.name,
      startsOn: efforts.startsOn,
      endsOn: efforts.endsOn,
      connectionId: effortLinks.connectionId,
    })
    .from(efforts)
    .innerJoin(
      effortLinks,
      and(eq(effortLinks.workspaceId, efforts.workspaceId), eq(effortLinks.effortId, efforts.id)),
    )
    .where(
      and(
        eq(efforts.brandId, q.brandId),
        eq(efforts.status, "active"),
        inArray(
          effortLinks.connectionId,
          read.map((c) => c.id),
        ),
        sql`(${efforts.startsOn} between ${q.from}::date and ${q.to}::date
          or ${efforts.endsOn} between ${q.from}::date and ${q.to}::date)`,
      ),
    );
  const provider = providerOf(read);
  // An effort with links on two connections read is one effort: flagged once, on its first.
  const seen = new Set<string>();
  const out: QueryFlag[] = [];
  for (const r of rows.sort((a, b) => a.connectionId.localeCompare(b.connectionId))) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const base = {
      through: null,
      source: provider.get(r.connectionId) ?? null,
      connection_id: r.connectionId,
      object: { level: "effort" as const, id: r.id, name: r.name },
    };
    if (r.startsOn && r.startsOn >= q.from && r.startsOn <= q.to) {
      out.push({ ...base, kind: "effort_started", date: r.startsOn, label: "Effort started" });
    }
    if (r.endsOn && r.endsOn >= q.from && r.endsOn <= q.to) {
      out.push({ ...base, kind: "effort_ended", date: r.endsOn, label: "Effort ended" });
    }
  }
  return out;
};

/** Organic posts (ADR 0052), on the day each was published in the brand's zone. */
const postFlags: FlagReader = async (tx, q, read) => {
  if (read.length === 0) return [];
  const zone = sql`(select ${brands.reportingTimeZone} from ${brands} where ${brands.id} = ${q.brandId})`;
  const day = sql<string>`((${socialPosts.publishedAt} at time zone ${zone})::date)::text`;
  const rows = await tx
    .select({
      connectionId: socialPosts.connectionId,
      postId: socialPosts.postId,
      title: socialPosts.title,
      day,
    })
    .from(socialPosts)
    .where(
      and(
        inArray(
          socialPosts.connectionId,
          read.map((c) => c.id),
        ),
        sql`${socialPosts.publishedAt} is not null`,
        sql`${day} between ${q.from} and ${q.to}`,
      ),
    );
  const provider = providerOf(read);
  return rows.map((r) => ({
    kind: "post_published",
    date: r.day,
    through: null,
    label: "Post published",
    source: provider.get(r.connectionId) ?? null,
    connection_id: r.connectionId,
    object: { level: "post", id: r.postId, name: r.title },
  }));
};

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Creative launches and stops (ADR 0053), from each ad's first and last day with impressions in
 * wh.ad_daily, on the platform's own days as the ad rows are. Several ads launched on one day in
 * one ad set are one "creative refresh" flag listing them. An ad's last day is a stop once
 * STOPPED_AFTER_DAYS days with none have followed it by the day the answer is complete through.
 */
const creativeFlags: FlagReader = async (tx, q, read) => {
  if (read.length === 0) return [];
  const rows = await tx
    .select({
      connectionId: adDaily.connectionId,
      adId: adDaily.adId,
      adGroupId: sql<string | null>`max(${adDaily.adGroupId})`,
      first: sql<string>`min(${adDaily.date})::text`,
      last: sql<string>`max(${adDaily.date})::text`,
    })
    .from(adDaily)
    .where(
      and(
        inArray(
          adDaily.connectionId,
          read.map((c) => c.id),
        ),
        sql`${adDaily.impressions} > 0`,
      ),
    )
    .groupBy(adDaily.connectionId, adDaily.adId)
    .having(
      sql`min(${adDaily.date}) between ${q.from}::date and ${q.to}::date
        or max(${adDaily.date}) between ${q.from}::date and ${q.to}::date`,
    );
  if (rows.length === 0) return [];
  const names = new Map(
    (
      await tx
        .select({ connectionId: ads.connectionId, adId: ads.adId, name: ads.name })
        .from(ads)
        .where(
          and(
            inArray(
              ads.connectionId,
              read.map((c) => c.id),
            ),
            inArray(ads.adId, [...new Set(rows.map((r) => r.adId))]),
          ),
        )
    ).map((a) => [`${a.connectionId}\u0000${a.adId}`, a.name]),
  );
  const groupIds = [...new Set(rows.flatMap((r) => (r.adGroupId ? [r.adGroupId] : [])))];
  const groupNames = new Map(
    groupIds.length === 0
      ? []
      : (
          await tx
            .select({
              connectionId: adGroups.connectionId,
              adGroupId: adGroups.adGroupId,
              name: adGroups.name,
            })
            .from(adGroups)
            .where(
              and(
                inArray(
                  adGroups.connectionId,
                  read.map((c) => c.id),
                ),
                inArray(adGroups.adGroupId, groupIds),
              ),
            )
        ).map((g) => [`${g.connectionId}\u0000${g.adGroupId}`, g.name]),
  );
  // An ad serving on the first day an account's ads were loaded may have started long before:
  // that day is where the history starts, not a launch.
  const earliest = new Map(
    (
      await tx
        .select({
          connectionId: adDaily.connectionId,
          first: sql<string>`min(${adDaily.date})::text`,
        })
        .from(adDaily)
        .where(inArray(adDaily.connectionId, [...new Set(rows.map((r) => r.connectionId))]))
        .groupBy(adDaily.connectionId)
    ).map((r) => [r.connectionId, r.first]),
  );
  const provider = providerOf(read);
  const nameOf = (connectionId: string, adId: string) =>
    names.get(`${connectionId}\u0000${adId}`) ?? null;
  const out: QueryFlag[] = [];
  // Launches by connection, ad set and day: one is a launch, several a refresh.
  const launches = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.first < q.from || r.first > q.to || r.first === earliest.get(r.connectionId)) continue;
    const key = r.adGroupId
      ? `${r.connectionId}\u0000${r.adGroupId}\u0000${r.first}`
      : `${r.connectionId}\u0000\u0000${r.first}\u0000${r.adId}`;
    launches.set(key, [...(launches.get(key) ?? []), r]);
  }
  for (const group of launches.values()) {
    const [one] = group;
    if (!one) continue;
    const base = {
      date: one.first,
      through: null,
      source: provider.get(one.connectionId) ?? null,
      connection_id: one.connectionId,
    };
    if (group.length === 1 || !one.adGroupId) {
      out.push({
        ...base,
        kind: "creative_launched",
        label: "Creative launched",
        object: { level: "ad", id: one.adId, name: nameOf(one.connectionId, one.adId) },
      });
      continue;
    }
    const listed = [...group].sort((a, b) => a.adId.localeCompare(b.adId));
    out.push({
      ...base,
      kind: "creative_refresh",
      label: `Creative refresh: ${group.length} ads`,
      object: {
        level: "ad_group",
        id: one.adGroupId,
        name: groupNames.get(`${one.connectionId}\u0000${one.adGroupId}`) ?? null,
      },
      ads: listed.map((r) => ({ id: r.adId, name: nameOf(r.connectionId, r.adId) })),
    });
  }
  const complete = q.completeThrough ?? q.to;
  for (const r of rows) {
    if (r.last < q.from || r.last > q.to) continue;
    if (addDays(r.last, STOPPED_AFTER_DAYS) > complete) continue;
    out.push({
      kind: "creative_stopped",
      date: r.last,
      through: null,
      label: "Creative stopped",
      source: provider.get(r.connectionId) ?? null,
      connection_id: r.connectionId,
      object: { level: "ad", id: r.adId, name: nameOf(r.connectionId, r.adId) },
    });
  }
  return out;
};

const LEVEL_WORDS = { account: "Account", campaign: "Campaign", ad_group: "Ad set", ad: "Ad" };
const CHANGE_WORDS: Record<ChangeKind, string> = {
  status: "status changed",
  budget: "budget changed",
  bid: "bid changed",
  targeting: "targeting changed",
  creative: "creative changed",
  schedule: "schedule changed",
  name: "renamed",
  other: "changed",
};

/** A change in Backcast's words: "Campaign budget changed", "Ad created". */
export function changeLabel(
  level: keyof typeof LEVEL_WORDS,
  kind: ChangeKind,
  newValue: string | null,
): string {
  const what = LEVEL_WORDS[level];
  if (kind === "status" && newValue === "CREATED") return `${what} created`;
  if (kind === "status" && newValue === "REMOVED") return `${what} removed`;
  return `${what} ${CHANGE_WORDS[kind]}`;
}

/**
 * Campaign changes (ADR 0053, section 3), from wh.ad_change_events: the platform's change log, or
 * changes seen by comparing settings snapshots, on or before the day seen. Each is named by what it
 * changed, with the campaign's, ad set's or ad's name as the platform gives it now.
 */
const changeFlags: FlagReader = async (tx, q, read) => {
  if (read.length === 0) return [];
  const ids = read.map((c) => c.id);
  const rows = await tx
    .select({
      connectionId: adChangeEvents.connectionId,
      day: sql<string>`${adChangeEvents.reportDate}::text`,
      level: adChangeEvents.level,
      campaignId: adChangeEvents.campaignId,
      adGroupId: adChangeEvents.adGroupId,
      adId: adChangeEvents.adId,
      kind: adChangeEvents.changeKind,
      oldValue: adChangeEvents.oldValue,
      newValue: adChangeEvents.newValue,
      precision: adChangeEvents.precision,
      campaignName: adCampaigns.name,
      adGroupName: adGroups.name,
      adName: ads.name,
    })
    .from(adChangeEvents)
    .leftJoin(
      adCampaigns,
      and(
        eq(adCampaigns.connectionId, adChangeEvents.connectionId),
        eq(adCampaigns.campaignId, adChangeEvents.campaignId),
      ),
    )
    .leftJoin(
      adGroups,
      and(
        eq(adGroups.connectionId, adChangeEvents.connectionId),
        eq(adGroups.adGroupId, adChangeEvents.adGroupId),
      ),
    )
    .leftJoin(
      ads,
      and(eq(ads.connectionId, adChangeEvents.connectionId), eq(ads.adId, adChangeEvents.adId)),
    )
    .where(
      and(
        inArray(adChangeEvents.connectionId, ids),
        sql`${adChangeEvents.reportDate} between ${q.from}::date and ${q.to}::date`,
      ),
    );
  const provider = providerOf(read);
  return rows.map((r) => {
    const object =
      r.level === "ad" && r.adId
        ? { level: "ad" as const, id: r.adId, name: r.adName }
        : r.level === "ad_group" && r.adGroupId
          ? { level: "ad_group" as const, id: r.adGroupId, name: r.adGroupName }
          : r.level !== "account" && r.campaignId
            ? { level: "campaign" as const, id: r.campaignId, name: r.campaignName }
            : null;
    return {
      kind: "campaign_change" as const,
      date: r.day,
      through: null,
      label: changeLabel(r.level, r.kind, r.newValue),
      source: provider.get(r.connectionId) ?? null,
      connection_id: r.connectionId,
      object,
      change: {
        kind: r.kind,
        old_value: r.oldValue,
        new_value: r.newValue,
        precision: r.precision,
      },
    };
  });
};

/**
 * The platforms whose connectors read a change log, by its stream, and what Backcast falls back
 * to when the connection lacks the access to read it (ADR 0053): each one's settings snapshot is
 * compared instead. `none` stays for a change log a later platform has no snapshot to back.
 */
export const CHANGE_LOGS: Readonly<
  Record<string, { stream: string; fallback: "snapshot" | "none" }>
> = {
  "google-ads": { stream: "change_events", fallback: "snapshot" },
  "meta-ads": { stream: "change_events", fallback: "snapshot" },
};

/** The connections read whose change log couldn't be read, as its stream's cursor says. */
export async function changeLogsUnread(
  tx: ScopedTx,
  read: readonly FlagConnection[],
): Promise<{ connectionId: string; provider: string; fallback: "snapshot" | "none" }[]> {
  const logged = read.filter((c) => CHANGE_LOGS[c.provider]);
  if (logged.length === 0) return [];
  const rows = await tx
    .select({ connectionId: syncState.connectionId, cursor: syncState.cursor })
    .from(syncState)
    .where(
      and(
        inArray(
          syncState.connectionId,
          logged.map((c) => c.id),
        ),
        eq(syncState.stream, "change_events"),
      ),
    );
  const denied = (cursor: string | null) => {
    if (!cursor) return false;
    try {
      const value = (JSON.parse(cursor) as { denied?: unknown }).denied;
      return Array.isArray(value) && value.length > 0;
    } catch {
      return false;
    }
  };
  const unread = new Set(rows.filter((r) => denied(r.cursor)).map((r) => r.connectionId));
  return logged
    .filter((c) => unread.has(c.id))
    .map((c) => ({
      connectionId: c.id,
      provider: c.provider,
      fallback: CHANGE_LOGS[c.provider]?.fallback ?? "none",
    }));
}

/** Each kind's reader. Kinds read together share one reader. */
const READERS: readonly { kinds: readonly FlagKind[]; read: FlagReader }[] = [
  { kinds: ["note"], read: noteFlags },
  { kinds: ["effort_started", "effort_ended"], read: effortFlags },
  { kinds: ["post_published"], read: postFlags },
  { kinds: ["creative_launched", "creative_stopped", "creative_refresh"], read: creativeFlags },
  { kinds: ["campaign_change"], read: changeFlags },
];

const KIND_ORDER = new Map<string, number>(
  [
    "note",
    "campaign_change",
    "creative_refresh",
    "creative_launched",
    "creative_stopped",
    "effort_started",
    "effort_ended",
    "post_published",
  ].map((k, i) => [k, i]),
);

/**
 * The flags on a query's days: by day, then kind. More than MAX_QUERY_FLAGS keeps the latest, and
 * says how many it kept.
 */
export async function queryFlags(
  tx: ScopedTx,
  q: FlagQuery,
): Promise<{
  flags: QueryFlag[];
  truncated: boolean;
  /** With campaign changes asked for: connections whose change log couldn't be read. */
  unread: Awaited<ReturnType<typeof changeLogsUnread>>;
}> {
  const wanted = (k: FlagKind) => q.kinds === true || q.kinds.includes(k);
  const read = await flagConnections(tx, q);
  const unread = wanted("campaign_change") ? await changeLogsUnread(tx, read) : [];
  const flags: QueryFlag[] = [];
  for (const reader of READERS) {
    if (!reader.kinds.some(wanted)) continue;
    flags.push(...(await reader.read(tx, q, read)).filter((f) => wanted(f.kind)));
  }
  flags.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (KIND_ORDER.get(a.kind) ?? 99) - (KIND_ORDER.get(b.kind) ?? 99) ||
      (a.connection_id ?? "").localeCompare(b.connection_id ?? "") ||
      (a.object?.id ?? "").localeCompare(b.object?.id ?? "") ||
      a.label.localeCompare(b.label),
  );
  if (flags.length <= MAX_QUERY_FLAGS) return { flags, truncated: false, unread };
  return { flags: flags.slice(-MAX_QUERY_FLAGS), truncated: true, unread };
}
