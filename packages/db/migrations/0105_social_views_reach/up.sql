-- Organic Facebook Pages and Instagram (ADR 0046). Three nullable columns on the account's days,
-- which YouTube and other providers leave null: Meta's views (times content was played or
-- displayed, counted differently from impressions, so never stored as them), saves, and a
-- platform's own engagement figure, kept beside the cross-platform social_engagements, never
-- instead of it. Postgres applies each change to every partition.
alter table wh.social_account_daily
  add column views bigint check (views >= 0),
  add column saves bigint check (saves >= 0),
  add column platform_engagements bigint check (platform_engagements >= 0);

-- Organic reach at the platform's own period (ADR 0046, as wh.ad_reach in ADR 0035): reach counts
-- people, so no row is ever summed with another, across periods, days or accounts (ADR 0002).
-- `day` is the one day; `week` and `days_28` the 7 and 28 days ending on period_end (Meta reports
-- a Page's for every day; Instagram's week is Monday to Sunday); `month` the calendar month ending
-- on period_end. Organic only: paid reach is wh.ad_reach's. Restated by delete and insert per
-- connection, period and window of period_end. Partitioned by month on period_end like every fact
-- table: call ensure_month_partitions before writing a window.
create table wh.social_reach (
  workspace_id uuid not null,
  connection_id uuid not null,
  account_id text not null check (length(account_id) between 1 and 100),
  period text not null check (period in ('day', 'week', 'days_28', 'month')),
  -- The period's last day, in the platform's zone.
  period_end date not null,
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  reach bigint not null check (reach >= 0),
  run_id uuid not null,
  check (
    period <> 'month'
    or period_end = (date_trunc('month', period_end) + interval '1 month - 1 day')::date
  ),
  primary key (workspace_id, connection_id, account_id, period, period_end),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (period_end);

-- The workspace's own rows, and every row to the system role (ADR 0001, 0018).
alter table wh.social_reach enable row level security;
alter table wh.social_reach force row level security;
create policy workspace_isolation on wh.social_reach
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_reach to backcast_system using (true) with check (true);

grant select, insert, delete on wh.social_reach to backcast_app, backcast_system;
