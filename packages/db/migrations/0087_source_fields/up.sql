-- Every source's own fields (ADR 0044, Stack A step 2): the fields a team picked on a connection,
-- and two long tables they land in, so a pick never changes the schema. Nothing writes or reads
-- them yet; the picked sync and the semantic layer do from later steps, behind
-- BACKCAST_SOURCE_FIELDS.

-- Each pick: one dimension, two to four dimensions landed together, or one metric, on one
-- connection. The connection's config holds `picks`, the list its connector reads, kept in step
-- with the rows here that land (every status but paused).
create table connection_field_picks (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  connection_id uuid not null,
  -- The connector SDK's pickKey: the fields' platform ids, sorted, joined by `|`.
  pick_key text not null check (length(pick_key) between 1 and 2000),
  -- Each field as the platform last gave it: id, kind, family, label, and for a metric its type,
  -- unit and aggregation, with its Backcast key. A FieldPickFields from @backcast/core.
  fields jsonb not null check (
    jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) between 1 and 4
  ),
  -- The Backcast key of a one-field pick: `<provider>.<name>` for a dimension, `field.<name>@<source>`
  -- for a metric. A combination has none of its own; each field keeps its key in `fields`.
  key text check (
    key ~ '^[a-z][a-z0-9_]{0,39}\.[a-z0-9_][a-z0-9_.]{0,63}$'
    or key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
  ),
  status text not null default 'backfilling'
    check (status in ('backfilling', 'live', 'paused', 'missing')),
  -- Hours between refreshes when slower than every sync (Decision 6); null is every sync.
  cadence_hours integer check (cadence_hours in (2, 4, 6, 12, 24)),
  -- Metric ids counted under several of the pick's values: grouped by it, no total (Decision 5).
  overlap_metrics text[] not null default '{}',
  picked_by uuid,
  picked_at timestamptz not null default now(),
  -- The daily catalog read: when the platform last listed every field, and since when it hasn't.
  last_seen_at timestamptz,
  missing_since timestamptz,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, pick_key),
  -- A missing pick says since when; a paused one keeps it, for when it's resumed.
  check (status <> 'missing' or missing_since is not null),
  check ((jsonb_array_length(fields) = 1) = (key is not null)),
  foreign key (workspace_id, connection_id) references connections (workspace_id, id)
    on delete cascade,
  foreign key (workspace_id, picked_by) references memberships (workspace_id, user_id)
    on delete set null (picked_by)
);

-- Picked fields by day, in the long shape custom data uses (ADR 0015): one metric's value for a
-- pick's dimension values on a day, or for a `distinct` metric a day, ISO week or month dated on
-- its first day (never summed across periods). A re-cut of its family's standard stream: never
-- summed with it. Partitioned by month on `date`; restated per pick over a window.
create table wh.picked_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  period text not null check (period in ('day', 'week', 'month')),
  pick_key text not null check (length(pick_key) between 1 and 2000),
  -- Each dimension's value by platform id, null for "(not set)", `(other)` on a folded row.
  dims jsonb not null check (jsonb_typeof(dims) = 'object'),
  -- The connector SDK's dimsKey: a hash of `dims`.
  dims_key text not null check (dims_key ~ '^[0-9a-f]{32}$'),
  -- The tail past the daily cap, or the platform's own `(other)` row.
  folded boolean not null default false,
  -- The platform's metric id.
  metric text not null check (length(metric) between 1 and 500),
  -- Exact, at any scale. A zero isn't written: no rows is no data.
  amount numeric not null check (amount <> 0),
  -- On amounts only, the source currency; converted when read.
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, period, pick_key, dims_key, metric),
  check (
    period = 'day'
    or (period = 'week' and extract(isodow from date) = 1)
    or (period = 'month' and extract(day from date) = 1)
  ),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Picked attributes of a record stream's records (Shopify's orders and lines, ADR 0034): one row
-- per record and picked field, restated with its record and joined to its facts, so it buckets
-- into the brand's reporting day exactly as the record does.
create table wh.picked_record_fields (
  workspace_id uuid not null,
  connection_id uuid not null,
  stream text not null check (stream ~ '^[a-z][a-z0-9_]{1,60}$'),
  record_id text not null check (length(record_id) between 1 and 1000),
  -- The platform's field id.
  field text not null check (length(field) between 1 and 500),
  -- A text attribute (null for "(not set)"), or an amount; never both.
  text_value text check (length(text_value) <= 500),
  amount numeric,
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  run_id uuid not null,
  primary key (workspace_id, connection_id, stream, record_id, field),
  check (text_value is null or amount is null),
  check (currency is null or amount is not null),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);

alter table connection_field_picks enable row level security;
alter table connection_field_picks force row level security;
create policy workspace_isolation on connection_field_picks
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on connection_field_picks to backcast_system using (true) with check (true);

alter table wh.picked_daily enable row level security;
alter table wh.picked_daily force row level security;
create policy workspace_isolation on wh.picked_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.picked_daily to backcast_system using (true) with check (true);

alter table wh.picked_record_fields enable row level security;
alter table wh.picked_record_fields force row level security;
create policy workspace_isolation on wh.picked_record_fields
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.picked_record_fields to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on connection_field_picks to backcast_app;
grant select, insert, delete on wh.picked_daily, wh.picked_record_fields
  to backcast_app, backcast_system;
