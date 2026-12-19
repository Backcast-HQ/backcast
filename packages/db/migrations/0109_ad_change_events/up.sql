-- Campaign changes (ADR 0053, section 3): what changed on a campaign, ad set or ad, and when, so a
-- chart can flag it. From the platform's change log where it has one (Google Ads' change_event,
-- Meta's ad account activities), or from comparing a day's settings snapshot with the one before
-- (wh.ad_settings_snapshot, below), which only says the change happened on or before the day it was
-- seen. Never who made a change: the platform's user is personal data no report needs.
--
-- One row per change, replaced whole by its event id each time the change log is read (a group
-- load, like Shopify's orders), dated report_date: the day of changed_at in the brand's reporting
-- zone at load time (report_tz), or for a change seen by comparing, the day it was seen.
-- Partitioned by month on report_date: call ensure_month_partitions before writing.
create table wh.ad_change_events (
  workspace_id uuid not null,
  connection_id uuid not null,
  event_id text not null check (length(event_id) between 1 and 300),
  changed_at timestamptz,
  report_date date not null,
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  -- exact: from the change log. on_or_before: seen by comparing snapshots.
  precision text not null check (precision in ('exact', 'on_or_before')),
  origin text not null check (origin in ('log', 'snapshot')),
  level text not null check (level in ('account', 'campaign', 'ad_group', 'ad')),
  campaign_id text check (length(campaign_id) between 1 and 200),
  ad_group_id text check (length(ad_group_id) between 1 and 200),
  ad_id text check (length(ad_id) between 1 and 200),
  change_kind text not null check (
    change_kind in ('status', 'budget', 'bid', 'targeting', 'creative', 'schedule', 'name', 'other')
  ),
  -- What it was and became, as the platform gives it, where it does: a status, an amount in the
  -- account's currency, a bid strategy's name. Never an audience's details.
  old_value text check (length(old_value) <= 500),
  new_value text check (length(new_value) <= 500),
  run_id uuid not null,
  constraint ad_change_events_exact check ((precision = 'exact') = (changed_at is not null)),
  primary key (workspace_id, connection_id, event_id, report_date),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (report_date);

-- The settings a connector can read of each campaign and ad set, as they stood on the day read
-- (ADR 0053, section 3): what Backcast compares day to day where a platform has no change log, or
-- the connection lacks the access to read it, and what a budget-pacing view could read later. A
-- setting the platform doesn't give is null. Append-only like every snapshot: re-reading a day
-- replaces that day's rows. Partitioned by month on date.
create table wh.ad_settings_snapshot (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  level text not null check (level in ('campaign', 'ad_group')),
  object_id text not null check (length(object_id) between 1 and 200),
  campaign_id text not null check (length(campaign_id) between 1 and 200),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  status text check (length(status) between 1 and 100),
  daily_budget numeric(20, 6) check (daily_budget >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  bid_strategy text check (length(bid_strategy) between 1 and 100),
  run_id uuid not null,
  check (daily_budget is null or currency is not null),
  primary key (workspace_id, connection_id, date, level, object_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- An ad's first and last day with impressions, for creative flags and ads_launched (ADR 0053,
-- section 4), read without scanning the account's days.
create index ad_daily_served on wh.ad_daily (workspace_id, connection_id, ad_id, date)
  where impressions > 0;

alter table wh.ad_change_events enable row level security;
alter table wh.ad_change_events force row level security;
create policy workspace_isolation on wh.ad_change_events
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.ad_change_events to backcast_system
  using (true) with check (true);

alter table wh.ad_settings_snapshot enable row level security;
alter table wh.ad_settings_snapshot force row level security;
create policy workspace_isolation on wh.ad_settings_snapshot
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.ad_settings_snapshot to backcast_system
  using (true) with check (true);

grant select, insert, delete on wh.ad_change_events, wh.ad_settings_snapshot
  to backcast_app, backcast_system;
