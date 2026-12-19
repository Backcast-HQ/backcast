// Organic social's capped re-cut (ADR 0022): wh.social_post_daily holds a platform's top posts a
// day and one folded `(other)` row with the rest of the day's account total. The post stream is
// re-read only over a short window, since it costs a request a day, while the totals are restated
// for longer. So each totals load recomputes `(other)` from the restated totals and the stored
// listed rows, with no API call, and the breakdown still adds up to the total.
import type { DateWindow } from "@backcast/connectors-sdk";
import type { ScopedTx } from "@backcast/db";
import { sql } from "drizzle-orm";

/** The measures social_post_daily shares with social_account_daily. */
const MEASURES = [
  "impressions",
  "video_views",
  "watch_minutes",
  "clicks",
  "likes",
  "comments",
  "shares",
  "followers_gained",
  "followers_lost",
] as const;

/**
 * Replaces the folded `(other)` rows of one connection's days in the window with each day's account
 * total less its listed posts. Only days (and accounts) the post stream has rows for are touched,
 * so a day it never read gets no `(other)`, and only days the totals have, so a day the totals
 * haven't reported yet keeps the `(other)` it has. A measure the total doesn't report stays null;
 * one the listed posts don't report leaves the whole total in `(other)`. The result may be
 * negative: the platform removes invalid views after the fact. Recomputing the post stream's own
 * days too gives what its connector computed from the same totals.
 */
export async function refoldSocialPosts(
  tx: ScopedTx,
  load: { connectionId: string; window: DateWindow; runId: string },
): Promise<void> {
  const columns = sql.raw(MEASURES.join(", "));
  const listed = sql.raw(
    MEASURES.map((m) => `sum(${m}) filter (where not folded) as ${m}`).join(", "),
  );
  const rest = sql.raw(MEASURES.map((m) => `a.${m} - coalesce(p.${m}, 0)`).join(", "));
  const inWindow = sql`connection_id = ${load.connectionId}
    and date between ${load.window.from}::date and ${load.window.to}::date`;
  // Writes to social_post_daily take turns with its own loads, as loadWh's do. Always after the
  // totals table's lock, so the two can't deadlock.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${load.connectionId}:wh.social_post_daily`}, 0))`,
  );
  // Days that had only an (other) row still had the post stream read: keep them covered.
  const folded = await tx.execute<{ date: string; account_id: string }>(sql`
    delete from wh.social_post_daily p
     where ${inWindow} and folded
       and exists (
         select 1 from wh.social_account_daily a
          where a.connection_id = p.connection_id and a.date = p.date
            and a.account_id = p.account_id
       )
    returning date::text as date, account_id`);
  const list = (values: string[], type: string) =>
    sql`array[${sql.join(
      values.map((v) => sql`${v}`),
      sql`, `,
    )}]::${sql.raw(type)}[]`;
  const days = list(
    folded.rows.map((r) => r.date),
    "date",
  );
  const accounts = list(
    folded.rows.map((r) => r.account_id),
    "text",
  );
  await tx.execute(sql`
    with covered as (
      select date, account_id, ${listed}
        from (
          select date, account_id, folded, ${columns}
            from wh.social_post_daily where ${inWindow}
          union all
          select d.date, d.account_id, true, ${sql.raw(MEASURES.map(() => "null").join(", "))}
            from unnest(${days}, ${accounts}) as d(date, account_id)
        ) rows
       group by date, account_id
    )
    insert into wh.social_post_daily
      (workspace_id, connection_id, date, account_id, post_id, folded, source_tz, ${columns}, run_id)
    select a.workspace_id, a.connection_id, a.date, a.account_id, '(other)', true, a.source_tz,
           ${rest}, ${load.runId}::uuid
      from wh.social_account_daily a
      join covered p on p.date = a.date and p.account_id = a.account_id
     where a.connection_id = ${load.connectionId}
       and a.date between ${load.window.from}::date and ${load.window.to}::date`);
}

/** The ages a post is snapshotted at (ADR 0052): its first 30 days, then days 60 and 90. */
export const SNAPSHOT_AGES: readonly number[] = [
  ...Array.from({ length: 31 }, (_, age) => age),
  60,
  90,
];

/**
 * YouTube's post snapshots (ADR 0052), from the per-video days it already reads: each video's
 * running totals from its publish day, at each snapshot age, so it reads like every other
 * platform's. Recomputed after each load of the video days for every snapshot day from the start
 * of the window on, since a running total there includes the window's days; a snapshot day before
 * the window only sums days that didn't change. Only videos published on or after the first day
 * read, and only up to the last day read, get one: before then, the running total isn't whole. A
 * video outside a day's top 200 has no row that day, so adds nothing to its total.
 */
export async function snapshotVideos(
  tx: ScopedTx,
  load: { connectionId: string; window: DateWindow; runId: string },
): Promise<void> {
  const [bounds] = (
    await tx.execute<{ first: string | null; last: string | null }>(sql`
      select min(date)::text as first, max(date)::text as last
        from wh.social_post_daily where connection_id = ${load.connectionId}`)
  ).rows;
  // Takes turns with the table's own loads, after social_post_daily's lock, as refolds do.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${load.connectionId}:wh.social_post_snapshot`}, 0))`,
  );
  await tx.execute(sql`
    delete from wh.social_post_snapshot
     where connection_id = ${load.connectionId} and snapshot_date >= ${load.window.from}::date`);
  if (!bounds?.first || !bounds.last || bounds.last < load.window.from) return;
  await tx.execute(
    sql`select ensure_month_partitions('wh.social_post_snapshot'::regclass, ${load.window.from}::date, ${bounds.last}::date)`,
  );
  const ages = sql`array[${sql.join(
    SNAPSHOT_AGES.map((a) => sql`${a}`),
    sql`, `,
  )}]::int[]`;
  await tx.execute(sql`
    with videos as (
      select p.workspace_id, p.connection_id, p.account_id, p.post_id, z.tz,
             (p.published_at at time zone z.tz)::date as published_date
        from wh.social_posts p
        cross join lateral (
          select d.source_tz as tz from wh.social_post_daily d
           where d.connection_id = p.connection_id and d.post_id = p.post_id limit 1
        ) z
       where p.connection_id = ${load.connectionId} and p.published_at is not null
    ),
    due as (
      select v.*, a.age, v.published_date + a.age as snapshot_date
        from videos v cross join unnest(${ages}) as a(age)
       where v.published_date >= ${bounds.first}::date
         and v.published_date + a.age between ${load.window.from}::date and ${bounds.last}::date
    )
    insert into wh.social_post_snapshot
      (workspace_id, connection_id, account_id, post_id, snapshot_date, published_date, age_days,
       source_tz, video_views, watch_minutes, likes, comments, shares, followers_gained,
       followers_lost, run_id)
    select d.workspace_id, d.connection_id, d.account_id, d.post_id, d.snapshot_date,
           d.published_date, d.age, d.tz,
           sum(r.video_views), sum(r.watch_minutes), sum(r.likes), sum(r.comments), sum(r.shares),
           sum(r.followers_gained), sum(r.followers_lost), ${load.runId}::uuid
      from due d
      join wh.social_post_daily r
        on r.connection_id = d.connection_id and r.post_id = d.post_id and not r.folded
       and r.date between d.published_date and d.snapshot_date
     group by d.workspace_id, d.connection_id, d.account_id, d.post_id, d.snapshot_date,
              d.published_date, d.age, d.tz`);
}
