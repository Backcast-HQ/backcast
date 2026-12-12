-- Everything useful from GA4 (ADR 0033), part one: the ecommerce funnel, new users and events on
-- the base report and its geography re-cut, and five new re-cuts (campaign, device, landing page,
-- page, events). Each re-cut is read only when a query needs one of its keys, never summed with
-- web_sessions_daily (ADR 0002). Partitioned by month on `date` like every wh fact table; call
-- ensure_month_partitions before writing a window. Paths never carry a query string.

-- Nullable: a row loaded before this migration has none until its window is synced again, and
-- null is no data, never 0.
-- Event value, the sum of every event's `value` parameter, is on the base and the events re-cut.
alter table wh.web_sessions_daily
  add column event_value numeric(20, 6);
alter table wh.web_sessions_daily
  add column new_users bigint check (new_users >= 0),
  add column event_count bigint check (event_count >= 0),
  add column add_to_carts bigint check (add_to_carts >= 0),
  add column checkouts bigint check (checkouts >= 0),
  add column purchases bigint check (purchases >= 0),
  add column purchase_revenue numeric(20, 6);
alter table wh.web_geo_daily
  add column new_users bigint check (new_users >= 0),
  add column event_count bigint check (event_count >= 0),
  add column add_to_carts bigint check (add_to_carts >= 0),
  add column checkouts bigint check (checkouts >= 0),
  add column purchases bigint check (purchases >= 0),
  add column purchase_revenue numeric(20, 6);

-- GA4 sessions by the session's campaign (UTM or auto-tagged Google Ads), with its source,
-- medium and channel group: a re-cut of web_sessions_daily with the same measures.
create table wh.web_campaign_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_name text not null check (length(campaign_name) between 1 and 500),
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  source text not null check (length(source) between 1 and 300),
  medium text not null check (length(medium) between 1 and 300),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sessions bigint not null check (sessions >= 0),
  engaged_sessions bigint not null check (engaged_sessions >= 0),
  screen_page_views bigint not null check (screen_page_views >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  total_revenue numeric(20, 6) not null,
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  new_users bigint not null check (new_users >= 0),
  event_count bigint not null check (event_count >= 0),
  add_to_carts bigint not null check (add_to_carts >= 0),
  checkouts bigint not null check (checkouts >= 0),
  purchases bigint not null check (purchases >= 0),
  purchase_revenue numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_name, campaign_id, source, medium, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- GA4 sessions by device category and new versus returning, with channel group: a re-cut of
-- web_sessions_daily with the same measures.
create table wh.web_device_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  device_category text not null check (length(device_category) between 1 and 50),
  new_vs_returning text not null check (length(new_vs_returning) between 1 and 50),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sessions bigint not null check (sessions >= 0),
  engaged_sessions bigint not null check (engaged_sessions >= 0),
  screen_page_views bigint not null check (screen_page_views >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  total_revenue numeric(20, 6) not null,
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  new_users bigint not null check (new_users >= 0),
  event_count bigint not null check (event_count >= 0),
  add_to_carts bigint not null check (add_to_carts >= 0),
  checkouts bigint not null check (checkouts >= 0),
  purchases bigint not null check (purchases >= 0),
  purchase_revenue numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, device_category, new_vs_returning, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- GA4 sessions by the page they began on, with channel group: a re-cut of web_sessions_daily with
-- the same measures, capped per day.
create table wh.web_landing_page_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- Without a query string. The tail past the connector's per-day cap, and GA4's own "(other)"
  -- row, is one row per channel group with folded true and landing_page '(other)': never a real path,
  -- which starts with a slash.
  landing_page text not null check (length(landing_page) between 1 and 500 and landing_page !~ '[?#]'),
  folded boolean not null default false check (folded = (landing_page = '(other)')),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sessions bigint not null check (sessions >= 0),
  engaged_sessions bigint not null check (engaged_sessions >= 0),
  screen_page_views bigint not null check (screen_page_views >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  total_revenue numeric(20, 6) not null,
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  new_users bigint not null check (new_users >= 0),
  event_count bigint not null check (event_count >= 0),
  add_to_carts bigint not null check (add_to_carts >= 0),
  checkouts bigint not null check (checkouts >= 0),
  purchases bigint not null check (purchases >= 0),
  purchase_revenue numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, landing_page, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- GA4 page views and the events on each page, by page path and channel group, capped per day.
-- Sessions aren't here: a session views many pages.
create table wh.web_page_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- Without a query string. The tail past the connector's per-day cap, and GA4's own "(other)"
  -- row, is one row per channel group with folded true and page_path '(other)': never a real path,
  -- which starts with a slash.
  page_path text not null check (length(page_path) between 1 and 500 and page_path !~ '[?#]'),
  folded boolean not null default false check (folded = (page_path = '(other)')),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  screen_page_views bigint not null check (screen_page_views >= 0),
  event_count bigint not null check (event_count >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, page_path, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Every GA4 event by name and channel group: its count, key event count and value (the sum of
-- its `value` parameter, in the property's currency).
create table wh.web_event_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  event_name text not null check (length(event_name) between 1 and 100),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  event_count bigint not null check (event_count >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  event_value numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, event_name, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.web_campaign_daily enable row level security;
alter table wh.web_campaign_daily force row level security;
create policy workspace_isolation on wh.web_campaign_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_campaign_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_campaign_daily to backcast_app, backcast_system;

alter table wh.web_device_daily enable row level security;
alter table wh.web_device_daily force row level security;
create policy workspace_isolation on wh.web_device_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_device_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_device_daily to backcast_app, backcast_system;

alter table wh.web_landing_page_daily enable row level security;
alter table wh.web_landing_page_daily force row level security;
create policy workspace_isolation on wh.web_landing_page_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_landing_page_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_landing_page_daily to backcast_app, backcast_system;

alter table wh.web_page_daily enable row level security;
alter table wh.web_page_daily force row level security;
create policy workspace_isolation on wh.web_page_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_page_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_page_daily to backcast_app, backcast_system;

alter table wh.web_event_daily enable row level security;
alter table wh.web_event_daily force row level security;
create policy workspace_isolation on wh.web_event_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_event_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_event_daily to backcast_app, backcast_system;

-- The base and geography streams backfill once more, so the new columns get a year of history and
-- not only the restatement window: the next run reads them as if new, as a config change does.
update sync_state s
set backfilled_from = null
from connections c
where c.workspace_id = s.workspace_id and c.id = s.connection_id
  and c.provider = 'ga4'
  and s.stream in ('sessions_by_channel_daily', 'geo_daily');
