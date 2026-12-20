// Optional warehouse data retention (ADR 0025): which monthly partitions are past a limit, and
// dropping one through drop_expired_partition (migration 0043), which only backcast_system may run.
import { keptFrom, retentionOn, type RetentionSettings } from "@backcast/core";

/** Anything that runs a parameterized query: a pg Client or Pool. */
export interface Queryable {
  query<R extends object>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
}

/** The first day each schema keeps, or null where it keeps everything. */
export interface RetentionCutoffs {
  /** For `raw`. */
  raw: string | null;
  /** For `wh` and `agg`. */
  wh: string | null;
}

export interface ExpiredPartition {
  /** Schema-qualified, as drop_expired_partition takes it. */
  partition: string;
  parent: string;
  /** The month it holds: `from` inclusive, `to` exclusive. */
  from: string;
  to: string;
  /** The planner's estimate; null when the table was never analyzed. */
  rowEstimate: number | null;
  /** The first day kept in its schema: what it's dropped against. */
  cutoff: string;
}

/**
 * Partitioned tables retention never drops, schema-qualified. A deal is one row on the day it was
 * created, and it's won or lost months later: dropping its creation month would take wins out of
 * months still kept, so CRM deals are kept whole (ADR 0025, amended). Subscriptions likewise: one
 * created years ago and canceled today counts on today (ADR 0048). And product reviews: their
 * running totals add up every review since the first, so an old month dropped would lower them in
 * months still kept (ADR 0047).
 */
export const KEPT_WHOLE: readonly string[] = [
  "wh.crm_deals",
  "wh.subscriptions",
  "wh.review_daily",
  "wh.review_product_daily",
];

/** Each schema's first kept day, from the settings, at `now`. */
export function retentionCutoffs(settings: RetentionSettings, now?: Date): RetentionCutoffs {
  return { raw: keptFrom(settings.rawMonths, now), wh: keptFrom(settings.whMonths, now) };
}

const monthAfter = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};

/**
 * Monthly partitions of partitioned `raw`, `wh` and `agg` tables whose whole month is before
 * their schema's cutoff, oldest first. Reads only the catalog, so any role may ask.
 */
export async function expiredPartitions(
  db: Queryable,
  cutoffs: RetentionCutoffs,
): Promise<ExpiredPartition[]> {
  if (cutoffs.raw === null && cutoffs.wh === null) return [];
  // Months compare as YYYYMM text: a partition is past when its month is before the cutoff's.
  const { rows } = await db.query<{
    partition: string;
    parent: string;
    schema: string;
    month: string;
    estimate: string | null;
  }>(
    `select n.nspname || '.' || c.relname as partition, n.nspname || '.' || p.relname as parent,
       n.nspname as schema, right(c.relname, 6) as month,
       case when c.reltuples < 0 then null else c.reltuples::bigint end as estimate
     from pg_inherits i
     join pg_class c on c.oid = i.inhrelid
     join pg_namespace n on n.oid = c.relnamespace
     join pg_class p on p.oid = i.inhparent
     where p.relkind = 'p' and c.relkind = 'r' and p.relnamespace = c.relnamespace
       and c.relname = p.relname || '_p' || right(c.relname, 6)
       and right(c.relname, 6) ~ '^[0-9]{4}(0[1-9]|1[0-2])$'
       and ((n.nspname = 'raw' and right(c.relname, 6) < $1)
         or (n.nspname in ('wh', 'agg') and right(c.relname, 6) < $2))
       and n.nspname || '.' || p.relname <> all($3::text[])
     order by right(c.relname, 6), 2`,
    [yyyymm(cutoffs.raw), yyyymm(cutoffs.wh), KEPT_WHOLE],
  );
  return rows.map((r) => {
    const from = `${r.month.slice(0, 4)}-${r.month.slice(4)}-01`;
    return {
      partition: r.partition,
      parent: r.parent,
      from,
      to: monthAfter(from),
      rowEstimate: r.estimate === null ? null : Number(r.estimate),
      cutoff: (r.schema === "raw" ? cutoffs.raw : cutoffs.wh) as string,
    };
  });
}

/** A cutoff as YYYYMM, or "" (before every month) to keep everything. */
const yyyymm = (cutoff: string | null) =>
  cutoff === null ? "" : cutoff.slice(0, 7).replace("-", "");

/**
 * Detaches and drops one partition through drop_expired_partition, in its own transaction: run it
 * as backcast_system. The function checks everything again and refuses what isn't past `cutoff`.
 */
export async function dropExpiredPartition(
  db: Queryable,
  partition: string,
  cutoff: string,
): Promise<{ parent: string; from: string; to: string; rowEstimate: number | null }> {
  const { rows } = await db.query<{
    parent: string;
    range_from: string;
    range_to: string;
    row_estimate: string | null;
  }>(
    `select parent, range_from::text, range_to::text, row_estimate
     from drop_expired_partition($1, $2::date)`,
    [partition, cutoff],
  );
  const row = rows[0];
  if (!row) throw new Error(`drop_expired_partition returned nothing for ${partition}`);
  return {
    parent: row.parent,
    from: row.range_from,
    to: row.range_to,
    rowEstimate: row.row_estimate === null ? null : Number(row.row_estimate),
  };
}

/**
 * What `backcast retention --dry-run` prints: the settings, each schema's first kept day, and every
 * partition the job would drop now, with its row estimate. Reads only; drops nothing.
 */
export async function retentionDryRun(
  db: Queryable,
  settings: RetentionSettings,
  now?: Date,
): Promise<string[]> {
  const setting = (months: number | null) =>
    months === null ? "unset, keeps everything" : `${months} months`;
  const cutoffs = retentionCutoffs(settings, now);
  const lines = [
    `raw: ${setting(settings.rawMonths)}${cutoffs.raw ? `, keeps from ${cutoffs.raw}` : ""}`,
    `wh and agg: ${setting(settings.whMonths)}${cutoffs.wh ? `, keeps from ${cutoffs.wh}` : ""}`,
  ];
  if (!retentionOn(settings)) return [...lines, "Retention is off: nothing would be dropped."];
  const expired = await expiredPartitions(db, cutoffs);
  if (expired.length === 0) return [...lines, "Nothing would be dropped now."];
  const rows = expired.reduce((n, p) => n + (p.rowEstimate ?? 0), 0);
  return [
    ...lines,
    `Would drop ${expired.length} partitions (about ${rows} rows):`,
    ...expired.map(
      (p) =>
        `  ${p.partition}  ${p.parent}  ${p.from} to ${p.to}  ${p.rowEstimate === null ? "rows unknown" : `about ${p.rowEstimate} rows`}`,
    ),
    "Dry run: nothing was dropped.",
  ];
}
