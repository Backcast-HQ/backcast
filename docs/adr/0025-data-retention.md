# 0025. Optional warehouse data retention

- Status: Accepted
- Amends: [0002](0002-warehouse.md): `raw` has no default retention. Two optional settings, one
  for `raw` and one for `wh` (with `agg`), drop whole monthly partitions past a limit. While one is
  set, loads are clipped to the months kept, and a `wh` load never clears a month `raw` can no
  longer refill: a window load stops at the oldest such month, and a Shopify order load replaces
  only the lines dated from it, not every line of the order.
  `agg` tables are partitioned by month like `wh`.
- Date: 2026-12-10

## Context

ADR 0002 says `raw` retention "is a setting (default 25 months)" and leaves the default as an open
question. No code reads such a setting, so today every install keeps every month of `raw`, `wh`
and `agg` for as long as it runs.

Some installs want less. A self-hosted install on a small disk, or a team whose policy says how
long it may keep data, needs a way to bound the warehouse without hand-written SQL. Others want the
opposite: an agency that reports year over year wants every month it has ever synced, and keeping
`raw` is what lets `wh` be rebuilt when a mapping changes (ADR 0002, "Rebuilding from raw").
Several platforms only hand out a limited history (Search Console holds 16 months, Meta 37), so a
month dropped from `raw` may be gone for good.

Fact tables are range-partitioned by month (ADR 0002), so dropping a month is dropping a
partition: no row-by-row deletes, no bloat to vacuum. But dropping a table needs its owner, and
`backcast_system`, the role the worker's system jobs run as, owns nothing (ADR 0018 also took away
its `BYPASSRLS`, though that never allowed a drop). The worker's job can't drop a partition by
itself.

## Decision

### Settings

- `BACKCAST_RAW_RETENTION_MONTHS` limits `raw`. `BACKCAST_WH_RETENTION_MONTHS` limits `wh`, and
  `agg` goes with it; `agg` has no setting of its own.
- Both are unset by default, which keeps everything. Every web and worker process must get the same
  values: each reads its own, and a worker without them would sync with no lock and no clipping.
  They are install-wide: every workspace gets
  the same limit.
- "N months" keeps the current month plus the N-1 complete months before it, counted in UTC. With
  N = 13 on December 10, 2026, the oldest month kept is December 2025.
- A value must be a whole number from 13 to 1200 (a hundred years; past that, leave it unset). 13
  covers the twelve-month backfill (ADR 0002).
  Months are counted in UTC while partitions hold local days, so for a brand behind UTC the oldest
  month goes a few hours before its local month ends; a twelve-month backfill run in those hours
  stops at the oldest kept day. That's accepted.
  The web app, the worker and the CLI refuse to start on anything else, with an error that names
  the setting and the value. When the `wh` limit is under 25 months they log a warning: a
  year-over-year comparison needs 24 complete months plus the current one.
- The web app and the worker both read them: the worker to drop months, the web app to say why a
  month has no data.

### The daily job

- When either setting is set, the worker schedules `warehouse.retention`, a system job on pg-boss
  with an exclusive policy, so one runs at a time across workers. It runs daily at a quiet hour.
- It drops monthly partitions of `raw` (with the `raw` limit) and of `wh` and `agg` (with the `wh`
  limit) whose whole range is before the oldest month kept. The limit applies to every partitioned
  table in those schemas, record tables such as `wh.shopify_orders` included, not only daily facts.
  `wh.crm_deals` is the one exception (amended at build, below).
- Dimension tables (campaigns, actions, flows, efforts and the like) are never partitioned and
  never dropped.
- No `agg` table exists yet. When one is added, it is range-partitioned by month on its day with
  `<table>_pYYYYMM` partitions, like `wh`, so the same job removes its old months. A rollup that
  can't be partitioned that way needs its own rule in its ADR before it ships, or dashboards
  reading it would keep showing removed months.
- A partition for the current month or a future month is never touched. The function below refuses
  one even if a caller asks.

### Dropping a partition

Migration 0043 adds `public.drop_expired_partition(partition_name text, cutoff date)`, a
`security definer` function owned by the migrating role, which owns the tables. It:

1. takes a schema-qualified name only, such as `wh.ad_campaign_daily_p202401`;
2. checks that it names a partition whose parent is a partitioned table in `raw`, `wh` or `agg`,
   that its name is the parent's name plus `_pYYYYMM`, and that its bounds are exactly that month;
3. checks that the month ends on or before `cutoff`, and that `cutoff` itself is no later than the
   first of the current month in UTC less twelve months, so no caller can drop inside the minimum;
4. takes the same per-parent advisory lock `ensure_month_partitions` takes, so the two never run
   on one table at once;
5. detaches the partition (a plain, non-concurrent `DETACH`) with `lock_timeout` set to two
   seconds, then drops the detached table, and returns the parent, the month's range and the
   planner's row estimate.

**Not stalling dashboards.** Removing a partition needs its parent to itself (access exclusive),
whether it's dropped while attached or detached first, and a plain `DETACH` keeps that lock until
the function's transaction commits, drop included. While the request waits, every later read of
the table queues behind it. What keeps dashboards moving is the short `lock_timeout`, not the
detach; detaching first just makes each step plain. So:

- We chose a plain detach under a short `lock_timeout` (two seconds) inside the function, with
  retries in the job, over `DETACH ... CONCURRENTLY`. The concurrent form takes no such lock, but
  it can't run in a transaction block, a function or a procedure, so it would have to run as
  top-level statements from a role that owns the tables: the worker would need the migrating
  role's credentials, which it must never hold.
- Behind a long read, the detach gives up after two seconds (`lock_not_available`) and changes
  nothing; dashboards wait at most those two seconds. The job sets that month aside, and the rest
  of that table's months with it, since the same read blocks them, and goes on with other tables.
  It then lets go of its advisory lock, waits 5, 30 and 120 seconds between rounds, and takes the
  lock again to retry what it set aside. What still can't be dropped is left for the next day's
  run. So syncs never wait on a blocked drop's retries.
- Once granted, the detach and the drop are catalog changes of a few milliseconds, in the
  function's one transaction (a security definer function can't commit part way); the files are
  removed when it commits.
- The job calls the function once per partition, each in its own transaction, so no table lock is
  held across partitions. (The job's advisory lock, below, is held for each turn of drops, never
  while it waits between rounds; it blocks only warehouse writers, not readers.)

Its `search_path` is fixed to `pg_catalog, pg_temp`, and every name in it is schema-qualified.
`EXECUTE` is revoked from `public` and granted to `backcast_system` only. Tests check each part:
the pinned `search_path`, a refusal for anything but a monthly partition of a partitioned table in
`raw`, `wh` or `agg` named for its parent, a refusal for any month not entirely before the cutoff
(the current and future months included), and that the app role can't run it. Anything it refuses raises an error and changes nothing. The grant is
there whether or not a setting is set: the function's own floor is the 13-month minimum, not the
install's setting, so code running as `backcast_system` could drop months older than that even on
an install that keeps everything. Only the retention job calls it, and only when a setting is set.

### Safety

- The job logs every partition it drops: the parent, the month's range and the row estimate.
- `backcast retention --dry-run` (the image's entrypoint, beside `web`, `worker` and `migrate`)
  reads the same settings and lists what the job would drop now, with row estimates, and drops
  nothing. Without `--dry-run` it refuses: only the worker's job drops.
- Every writer that inserts into `raw`, `wh` or `agg` holds a shared advisory lock while it writes:
  syncs and the worker's demo load today, and any later one (a replay, the job that recomputes
  Shopify report dates after a reporting-zone change, an `agg` rebuild) must too. Writers that only
  delete (the connection purge) don't need it: a delete can't bring a month back. The demo CLI is
  for an empty install and doesn't take it; it still clips to the floors. The job takes the same
  lock exclusively for each turn of drops, and works out its cutoffs under it, so it never drops a
  month a sync is writing to.
- The job first tries for the lock without waiting in line, every fifteen seconds while a sync
  holds it, for 20 minutes in all. Postgres queues a shared request behind a waiting exclusive one,
  so while the job only tries, no sync ever waits behind it.
- If syncs never all let go in those 20 minutes, the job waits in line, for up to 30 minutes:
  a sync's pg-boss expiry (its own deadline is 25, and a load running then finishes first), so it
  gets the lock once the syncs running then have ended, and
  a stream of overlapping syncs can't keep it out. The cost, only on an install that busy, once a
  day: syncs that start while it waits queue behind it, give up after two minutes and fail, and are
  retried like any other failed sync. If it still can't get the lock it fails, and pg-boss tries it
  again half an hour later. Later turns of the same run only try; what they can't reach waits for
  the next run.
- It drops at most 20 months a turn, then lets go of the lock and takes it again, so the first run
  on an install with years of data doesn't hold syncs for minutes. A turn is seconds, plus two for
  each table a long read blocks.
- A sync waits for the lock at most two minutes, which covers a turn. That wait counts inside the
  sync's own 25-minute deadline, so the sync still ends within its pg-boss expiry. Each sync holds
  the shared lock on a connection of its own, so syncs in one worker still run side by side. The
  job takes no lock at all when neither setting is set.
- Postgres lets go of a session's advisory locks when its connection ends. The job checks its lock
  is still held before each drop, and stops if it isn't. Lock connections send TCP keepalives from
  30 seconds idle, both ways, so a NAT or load balancer doesn't drop them quietly, and the server
  ends a dead idle session, and its lock, in about a minute. A session waiting in line doesn't
  read its socket, so the server also checks its client every ten seconds while it waits
  (`client_connection_check_interval`, where the platform supports it; elsewhere `lock_timeout`
  bounds the wait). The job also stops when pg-boss
  aborts it, so a retry never runs beside it.
- The shared lock is taken once per job, at its outermost writer, never again by a load inside it,
  so one job uses one lock connection.
- The lock's key is a fixed number above 2^32, so it can't meet the per-table keys, which are table
  oids.
- Backups (the compose stack's `backup` service) keep dropped months until they rotate out.

### No resurrection, and nothing cleared that can't be refilled

Two rules bound every load:

- **No resurrection.** Nothing writes `raw` rows for a month past the `raw` limit, or `wh` rows for
  a month past the `wh` limit, so no dropped month is made again.
- **Nothing cleared that can't be refilled.** A `wh` load clears days and refills them from `raw`.
  When `raw` keeps fewer months than `wh`, a `wh` load touches only the months `raw` still keeps,
  and never clears a `wh` month it can't refill. Those months stay as they are until the `wh` limit
  drops them.

So a `raw` load starts at `raw`'s oldest kept day, and a `wh` load at the later of `wh`'s and
`raw`'s. Each load works these out when it runs, while its writer holds the shared lock, so a month
the job has just dropped is never recreated by a load that started before midnight on the 1st.
Every writer goes through these loads, or clips the same way:

- A `raw` window (restatement, backfill) is clipped to `raw`'s oldest kept day, and rows before it
  aren't landed, so no partition is made for them. A group (an order) lands only its kept days.
- A `wh` window load (restatement, backfill, a replay from `raw`) is clipped the same way to its
  own floor before it creates partitions, deletes or inserts. Its rows keep their `raw` day, so the
  floor needs no margin. A window entirely before it loads
  nothing.
- A rewrite of Shopify report dates (after a reporting-zone change) leaves out rows whose new
  date falls in a month past the limit, as a group load does. The other way round is lost: a line
  whose old date was in a dropped month can't move into the first kept day, so that day may come
  up a little short after a zone change, with no warning, unless the rewrite reads it back from
  `raw` (which only holds it when the `raw` limit is longer than the `wh` limit). That's accepted:
  it's a few hours of one day, once per zone change. Near a floor two days after `raw`'s (below),
  the rewrite also deletes a group's lines dated before the floor whose new date is on or after it,
  so a line never counts twice; no zone-change path exists yet, and the one that's built must.
- A `wh` group load (Shopify, restated by order) maps every line of an order but deletes and
  inserts only the lines dated from its floor. An order from before the limit that changes today
  lands its new lines, and its old ones stay as they are. When `raw`'s limit sets the floor (it's
  shorter than the `wh` limit, or the two are equal), it starts two days later, since a line's
  report day (in the brand's zone) can be a day or two after its `raw` day (in the shop's zone).
  Shopify tables are only ever loaded this way, never by window.

The cost: with a `raw` limit shorter than the `wh` limit (or `raw` limited and `wh` not), a
backfill that reaches past the `raw` limit (Search Console reads 16 months) fills `wh` only as far
back as `raw` keeps, and a correction to an old order reaches `wh` only for its lines `raw` still
keeps. Worse, a replay after a stream's definition changes (ADR 0002, "Rebuilding from raw")
rebuilds only the months `raw` keeps: older `wh` months stay under the old definition, with no
value for a new measure, while looking complete. Set the `raw` limit at
least as long as the `wh` limit to avoid both. The restatement guard (ADR 0002) compares what a
platform returned with what `raw` held in the window; months `raw` no longer keeps count as empty,
which can only make it hold less often.

### Measures that look back across months

Anything that reads history to label a day changes when old months go. `wh.shopify_orders` keeps
`customer_key` so new and returning customers can be told apart (ADR 0002); once its old months
are dropped, a customer whose earlier orders were in them reads as new. No metric reads that yet.
When one does, it must not take "first order" from the `wh` months kept alone while a `wh` limit is
set: it keeps a first-order day per customer key outside the dropped partitions, or its answers
carry the `data_retention` warning whatever their range.

### What people see

- For a month past the `wh` limit, dashboards say "Removed by your data retention setting
  (N months)" where they would say "No data".
- The query API, MCP and the AI read the same through the semantic layer: a query whose range
  starts before the oldest kept month gets a `data_retention` warning, with `months` and
  `removed_before` (the first kept day), in the existing warnings list. It's additive to `/v1`.
- A target whose period lies entirely before the oldest kept month says the same instead of
  reading as missed. One whose period only starts before it says retention cut its period short,
  rather than comparing a partial actual with the whole target.
- A dashboard tile or chart whose range starts before the oldest kept month shows the query's
  `data_retention` warning beside its numbers, so a total over a quarter or year the limit cuts
  into isn't read as the whole.

### Cloud seam

A host service (ADR 0017) could later set retention per workspace, for example per plan. It isn't
built: the settings stay install-wide, and a host that needs more files a core request.

Per-workspace retention can't work by dropping partitions: each partition holds one month for every
workspace. It would mean deleting a workspace's rows past its limit (row by row, with the vacuum
that brings), or leaving the rows and hiding months past the limit when they're read, through the
host service, in the semantic layer. Either way people see the same message, "Removed by your data
retention setting (N months)", with the plan's limit as N.

## Consequences

- Installs that set nothing behave exactly as before.
- An install can bound its disk use by month, cheaply: dropping a partition is quick and leaves
  nothing to vacuum.
- A `raw` limit trades rebuilds for space. A month dropped from `raw` can only come back by
  fetching it again, and some platforms no longer hold that history. A month dropped from `wh` is
  gone from dashboards, the API and exports.
- Loads carry one more check while retention is on, and syncs one more lock and one more
  connection each. Syncs wait only while the job drops a turn of months, seconds a day, except on an install so busy the job has to wait in line (above).
- Dropping a month briefly blocks reads and writes of its table: at most two seconds while the
  detach waits for its lock (then it gives up and tries later), and a few milliseconds once it has
  it.
- A new partitioned table in `raw`, `wh` or `agg` is covered without further work, as long as it
  follows the `<table>_pYYYYMM` naming `ensure_month_partitions` already uses.

## Settled at acceptance

A maintainer accepted this ADR on December 10, 2026, and settled:

- No default: both settings are unset, and unset keeps everything. This replaces ADR 0002's
  "default 25 months" and closes its open question on the `raw` default.
- The minimum is 13 months for either setting, refused at startup; a `wh` limit under 25 months is
  allowed with a warning.
- Install-wide only. Per-workspace retention through a host service is left for later and not
  built.

## Amended at build

1. **CRM deals are kept whole.** `wh.crm_deals` (ADR 0022) holds one row per deal on the day it
   was created, and a deal is won or lost months later. Dropping its creation month would take
   wins out of months still kept, and a floor on group loads would never land a long-cycle deal's
   win. So the daily job never lists its partitions (`KEPT_WHOLE` in `packages/db`),
   `drop_expired_partition` refuses them whoever asks (migration 0049), and group loads into it
   take no floor. Its raw rows stay under the `raw` limit: HubSpot's deal rows are
   dated by the deal's last change, so a deal that still changes is always in raw, and a load
   reads only the copies from raw's first kept day, leaving an older copy for the job to drop. It
   replaces only the deals raw holds from that day, so a change raw didn't keep never deletes a
   deal, and a deal raw no longer holds can't be rebuilt from raw: a reload of every group, after
   a change of reporting zone, leaves it on the days it had. A
   query reaching before the `wh` limit still carries the `data_retention` warning, though deal
   metrics there are whole.
2. **Product reviews are kept whole too** (ADR 0047, migration 0113). `reviews_total` and
   `review_rating` add up every review since the first, so dropping an old month of
   `wh.review_daily` or `wh.review_product_daily` would lower them in months still kept. Both are
   in `KEPT_WHOLE`, and `drop_expired_partition` refuses them, as it does CRM deals and Recharge's
   `wh.subscriptions` (ADR 0048, migration 0106).

## Open questions

None.
