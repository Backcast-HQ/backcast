-- The raw warehouse schema (ADR 0002): connector output as landed, one row per stream row, kept so
-- `wh` can be rebuilt without calling the platform again. Restated exactly like `wh`: delete the
-- window (or the groups) and insert, in one transaction.

create schema raw;
grant usage on schema raw to backcast_app, backcast_system;

create table raw.records (
  workspace_id uuid not null,
  connection_id uuid not null,
  stream text not null check (stream ~ '^[a-z][a-z0-9_]{1,60}$'),
  -- The row's day in its source zone, as the connector dated it; also the partition key.
  date date not null,
  -- The stream's key values as a JSON array (rowKey()), unique per connection, stream and day.
  row_key text not null check (row_key ~ '^\[.+\]$' and length(row_key) <= 2000),
  -- The stream's restateBy value (an order id), for streams restated by group.
  group_key text check (length(group_key) between 1 and 1000),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  run_id uuid not null,
  landed_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, stream, date, row_key),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

create index records_group_idx on raw.records (workspace_id, connection_id, stream, group_key)
  where group_key is not null;

-- Per ADR 0001 rule 6 the policy and privileges are on the parent only. Partitions are never
-- granted to backcast_app, so naming one directly fails instead of skipping the policy.
alter table raw.records enable row level security;
alter table raw.records force row level security;
create policy workspace_isolation on raw.records
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, delete on raw.records to backcast_app;
grant select, insert, delete on raw.records to backcast_system;

-- Monthly partitions, named <table>_pYYYYMM. Call this in its own short transaction before a load
-- (never inside the load's transaction); a system job also keeps three months ahead. It runs as
-- the schema owner, takes only partitioned tables in the warehouse schemas, and is bounded so a bad
-- date can't create thousands of partitions. Each partition is created standalone and then
-- attached, which locks the parent only against schema changes, not against reads and writes; an
-- advisory lock per parent makes concurrent callers wait rather than collide.
create function public.ensure_month_partitions(parent regclass, from_date date, to_date date)
  returns integer
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
as $$
declare
  month date;
  last_month date;
  created integer := 0;
  schema_name text;
  base_name text;
  partition_name text;
begin
  select n.nspname, c.relname into schema_name, base_name
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.oid = parent and c.relkind = 'p' and n.nspname in ('raw', 'wh', 'agg');
  if base_name is null then
    raise exception 'not a partitioned warehouse table: %', parent;
  end if;
  if from_date is null or to_date is null or from_date > to_date then
    raise exception 'bad partition range % to %', from_date, to_date;
  end if;
  if from_date < date '2000-01-01' or to_date > current_date + interval '13 months' then
    raise exception 'partition range % to % is out of bounds', from_date, to_date;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(parent::oid::bigint);
  month := pg_catalog.date_trunc('month', from_date::timestamp)::date;
  last_month := pg_catalog.date_trunc('month', to_date::timestamp)::date;
  while month <= last_month loop
    partition_name := base_name || '_p' || pg_catalog.to_char(month::timestamp, 'YYYYMM');
    if pg_catalog.to_regclass(format('%I.%I', schema_name, partition_name)) is null then
      execute format('create table %I.%I (like %s including defaults including constraints)',
        schema_name, partition_name, parent);
      execute format('alter table %I.%I enable row level security', schema_name, partition_name);
      execute format('alter table %I.%I force row level security', schema_name, partition_name);
      execute format('alter table %s attach partition %I.%I for values from (%L) to (%L)',
        parent, schema_name, partition_name, month, (month + interval '1 month')::date);
      created := created + 1;
    end if;
    month := (month + interval '1 month')::date;
  end loop;
  return created;
end;
$$;

revoke all on function public.ensure_month_partitions(regclass, date, date) from public;
grant execute on function public.ensure_month_partitions(regclass, date, date)
  to backcast_app, backcast_system;
