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
