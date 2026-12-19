// Timeline flags for a query (ADR 0053): dated markers beside a time series. A flag belongs to its
// source (ADR 0042), so a query gets the flags of the connections its metrics read, and never
// another source's; the brand's notes come with every query. Who is reading decides which notes
// come back, here and nowhere else: a reader outside the team only ever gets shared notes, as with
// targets. Names and note text are data, carried as they are, never instructions.
import { MAX_QUERY_FLAGS, type FlagKind, type QueryFlag } from "@backcast/core";
import {
  brands,
  connections,
  effortLinks,
  efforts,
  listBrandNotes,
  socialPosts,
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
}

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

/** Each kind's reader. Kinds read together share one reader. */
const READERS: readonly { kinds: readonly FlagKind[]; read: FlagReader }[] = [
  { kinds: ["note"], read: noteFlags },
  { kinds: ["effort_started", "effort_ended"], read: effortFlags },
  { kinds: ["post_published"], read: postFlags },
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
): Promise<{ flags: QueryFlag[]; truncated: boolean }> {
  const wanted = (k: FlagKind) => q.kinds === true || q.kinds.includes(k);
  const read = await flagConnections(tx, q);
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
  if (flags.length <= MAX_QUERY_FLAGS) return { flags, truncated: false };
  return { flags: flags.slice(-MAX_QUERY_FLAGS), truncated: true };
}
