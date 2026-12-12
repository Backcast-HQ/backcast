-- Reach and frequency at the platform's own period (ADR 0035, ADR 0002): the warehouse's first
-- period table. Reach counts people, so a week's isn't the sum of its days nor a month's the sum
-- of its weeks: each row is one platform-reported period, for a campaign or (campaign_id null)
-- the whole account, with the same period's impressions so frequency is a ratio within one row.
-- Never summed across periods, campaigns, connections or platforms. Restated by delete and
-- insert per connection and period kind; the current period holds reach to date until it closes.
-- Partitioned by month on period_start like every fact table, though it holds only a few rows per
-- campaign a month, so retention drops its old months as it does theirs (ADR 0025): call
-- ensure_month_partitions before writing a window.
create table wh.ad_reach (
  workspace_id uuid not null,
  connection_id uuid not null,
  period text not null check (period in ('week', 'month')),
  -- A Monday for a week, the 1st for a month, in the account's zone (UTC for LinkedIn).
  period_start date not null,
  campaign_id text check (length(campaign_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  reach bigint not null check (reach >= 0),
  impressions bigint not null check (impressions >= 0),
  run_id uuid not null,
  check (
    (period = 'week' and extract(isodow from period_start) = 1)
    or (period = 'month' and extract(day from period_start) = 1)
  ),
  constraint ad_reach_key unique nulls not distinct
    (workspace_id, connection_id, period, period_start, campaign_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (period_start);

-- The workspace's own rows, and every row to the system role (ADR 0001, 0018).
alter table wh.ad_reach enable row level security;
alter table wh.ad_reach force row level security;
create policy workspace_isolation on wh.ad_reach
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.ad_reach to backcast_system using (true) with check (true);

grant select, insert, delete on wh.ad_reach to backcast_app, backcast_system;
