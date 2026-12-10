# 0025. Optional warehouse data retention

- Status: Accepted
- Amends: [0002](0002-warehouse.md): `raw` has no default retention. Two optional settings, one
  for `raw` and one for `wh` (with `agg`), drop whole monthly partitions past a limit. While one is
  set, `wh` loads are clipped to the months kept: a window load stops at the oldest kept month, and
  a Shopify order load replaces only the lines dated in kept months, not every line of the order.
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
- Both are unset by default, which keeps everything. They are install-wide: every workspace gets
  the same limit.
- "N months" keeps the current month plus the N-1 complete months before it, counted in UTC. With
  N = 13 on December 10, 2026, the oldest month kept is December 2025.
- A value must be a whole number of at least 13, which covers the twelve-month backfill (ADR 0002).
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
- Dimension tables (campaigns, actions, flows, efforts and the like) are never partitioned and
  never dropped.
- No `agg` table exists yet. When one is added, it is range-partitioned by month on its day with
  `<table>_pYYYYMM` partitions, like `wh`, so the same job removes its old months. A rollup that
  can't be partitioned that way needs its own rule in its ADR before it ships, or dashboards
  reading it would keep showing removed months.
- A partition for the current month or a future month is never touched. The function below refuses
  one even if a caller asks.

### Dropping a partition

Migration 0043 adds `public.drop_expired_partition(partition text, cutoff date)`, a
`security definer` function owned by the migrating role, which owns the tables. It:

1. takes a schema-qualified name only, such as `wh.ad_campaign_daily_p202401`;
2. checks that it names a partition whose parent is a partitioned table in `raw`, `wh` or `agg`,
   that its name is the parent's name plus `_pYYYYMM`, and that its bounds are exactly that month;
3. checks that the month ends on or before `cutoff`, and that `cutoff` itself is no later than the
   first of the current month in UTC less twelve months, so no caller can drop inside the minimum;
4. takes the same per-parent advisory lock `ensure_month_partitions` takes, so the two never run
   on one table at once, then detaches the partition and drops it, waiting at most five seconds
   for table locks, and returns the parent, the month's range and the planner's row estimate.

Detaching and dropping take an access exclusive lock on the parent, so reads and writes of that
table, in every workspace, wait for it. The wait is short: the drop itself is quick, the function
gives up after five seconds rather than queue behind a long read (the job tries that month again
on its next run), and the job calls it once per partition, each in its own transaction, so no lock
is held across partitions. (The job's advisory lock, below, is held for the whole run; it blocks
only warehouse writers, not readers.) Once the lock is granted, the detach and drop themselves take
a moment more. `DETACH ... CONCURRENTLY` would avoid the lock, but it can't run inside a
function or a transaction.

Its `search_path` is fixed to `pg_catalog, pg_temp`. `EXECUTE` is revoked from `public` and granted
to `backcast_system` only. Anything it refuses raises an error and changes nothing. The grant is
there whether or not a setting is set: the function's own floor is the 13-month minimum, not the
install's setting, so code running as `backcast_system` could drop months older than that even on
an install that keeps everything. Only the retention job calls it, and only when a setting is set.

### Safety

- The job logs every partition it drops: the parent, the month's range and the row estimate.
- `backcast retention --dry-run` (the image's entrypoint, beside `web`, `worker` and `migrate`)
  reads the same settings and lists what the job would drop now, with row estimates, and drops
  nothing. Without `--dry-run` it refuses: only the worker's job drops.
- Every writer to `raw`, `wh` and `agg` holds a shared advisory lock while it writes: syncs and the
  demo load today, and any later writer (a replay, the job that recomputes Shopify report dates
  after a reporting-zone change, an `agg` rebuild) must too. The job takes the same lock
  exclusively before it lists partitions and holds it until it's done. It never drops a month a
  sync is writing to, and a sync that starts meanwhile waits for it. Postgres queues a shared
  request behind a waiting exclusive one, so a steady stream of syncs can't keep the job out.
  If the job can't get the lock within ten minutes it fails, and pg-boss tries it again later.
  Its key is a fixed number above 2^32, so it can't meet the per-table keys, which are table oids.
- The cost: while the job waits for a long sync (a backfill) to finish, syncs that start meanwhile
  wait behind it, up to fifteen minutes, then fail and are retried like any other failed sync. The
  job runs once a day at a quiet hour, holds the lock for seconds once it has it, and takes no lock
  at all when neither setting is set. Each sync holds the shared lock on a connection of its own, so
  syncs in one worker still run side by side.
- Backups (the compose stack's `backup` service) keep dropped months until they rotate out.

### No resurrection

Nothing writes `wh` rows for a month past the `wh` limit, whatever writes them. Each load works
out the oldest kept month when it runs, while its writer holds the shared lock, so a month the job
has just dropped is never recreated by a load that started before midnight on the 1st. Every writer
goes through these loads, or clips the same way:

- A window load (restatement, backfill) is clipped to the oldest month `wh` keeps before it creates
  partitions, deletes or inserts. A window entirely past the limit loads nothing.
- A rewrite of Shopify report dates (after a reporting-zone change) leaves out rows whose new
  date falls in a month past the limit, as a group load does. The other way round is lost: a line
  whose old date was in a dropped month can't move into the first kept day, so that day may come
  up a little short after a zone change, with no warning, unless the rewrite reads it back from
  `raw` (which only holds it when the `raw` limit is longer than the `wh` limit). That's accepted:
  it's a few hours of one day, once per zone change.
- A replay from `raw` that no sync just landed is clipped to the later of the two oldest kept
  months, `wh`'s and `raw`'s, so it never empties `wh` rows for months `raw` no longer holds.
- A group load (Shopify, restated by order) maps every line of an order but deletes and inserts
  only the lines dated in kept months. An order from before the limit that changes today lands its
  new lines, and its old ones stay gone.

`raw` is not clipped. When the `raw` limit is shorter than the `wh` limit, a sync that reads an old
order lands all of it in `raw` so `wh` can be built from it, and the next run drops `raw`'s old
month again. The same goes for a stream whose backfill reaches further than the `raw` limit (Search
Console reads 16 months): its first backfill lands those months in `raw`, and the job drops them
again. Only a backfill does this (a new connection's first syncs, or a stream whose state was
reset), a chunk per run; incremental syncs read recent days. The restatement guard (ADR 0002) runs on `raw`, which isn't clipped, so its row
counts are unchanged.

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

## Consequences

- Installs that set nothing behave exactly as before.
- An install can bound its disk use by month, cheaply: dropping a partition is quick and leaves
  nothing to vacuum.
- A `raw` limit trades rebuilds for space. A month dropped from `raw` can only come back by
  fetching it again, and some platforms no longer hold that history. A month dropped from `wh` is
  gone from dashboards, the API and exports.
- Loads carry one more check while retention is on, and syncs one more lock and one more
  connection each. Once a day, syncs may wait while the job waits for a long sync (above).
- Dropping a month briefly blocks reads and writes of its table: up to five seconds of waiting for
  the lock, then the moment the drop takes.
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

## Open questions

None.
