-- Custom data (ADR 0015): numbers a person keeps in a sheet, one row per connection, day, set of
-- text values and mapped number column. Partitioned by month like every wh fact table; call
-- ensure_month_partitions before writing a window.
create table wh.custom_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- The row's text values joined, as the connector keys it: one row per set of values a day.
  dims_key text not null,
  -- The metric key after `custom.`: the column's header, lowercased, punctuation made `_`.
  metric text not null check (length(metric) between 1 and 64),
  -- The column's header as the sheet has it.
  label text not null check (length(label) between 1 and 200),
  -- The row's text values, header to value (null for a blank cell).
  dimensions jsonb not null default '{}' check (jsonb_typeof(dimensions) = 'object'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  -- Exact, at any scale: a sheet's numbers are neither money nor counts Backcast knows of.
  value numeric not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, dims_key, metric),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.custom_daily enable row level security;
alter table wh.custom_daily force row level security;
create policy workspace_isolation on wh.custom_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, delete on wh.custom_daily to backcast_app, backcast_system;
