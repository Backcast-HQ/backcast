-- Region and country (ADR 0031): where sessions, orders and sales happened, at state level at the
-- finest. A country is an ISO 3166-1 alpha-2 code; a region is the English name of a state or
-- province, as GA4 and Shopify both name it, always with its country. Unknown is null. Nothing
-- finer (city, postal code, street) is ever stored.

-- GA4 sessions per property day by country, region and channel group: a re-cut of
-- web_sessions_daily, read only when a query groups or filters by a place, never summed with it.
-- Partitioned by month on `date` like every wh fact table; call ensure_month_partitions before
-- writing a window.
create table wh.web_geo_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- GA4's countryId; null for "(not set)".
  country_code char(2) check (country_code ~ '^[A-Z]{2}$'),
  -- GA4's region, an English subdivision name; null for "(not set)".
  region text check (length(region) between 1 and 200),
  channel_group text not null check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sessions bigint not null check (sessions >= 0),
  engaged_sessions bigint not null check (engaged_sessions >= 0),
  screen_page_views bigint not null check (screen_page_views >= 0),
  key_events numeric(20, 6) not null check (key_events >= 0),
  total_revenue numeric(20, 6) not null,
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  run_id uuid not null,
  -- Not a primary key: an unknown place is null, which a primary key can't hold. Nulls count as
  -- equal here, so one unknown place per day and channel group is still one row.
  constraint web_geo_daily_key unique nulls not distinct
    (workspace_id, connection_id, date, country_code, region, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.web_geo_daily enable row level security;
alter table wh.web_geo_daily force row level security;
create policy workspace_isolation on wh.web_geo_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_geo_daily to backcast_system
  using (true) with check (true);

grant select, insert, delete on wh.web_geo_daily to backcast_app, backcast_system;

-- A Shopify order's place: its shipping address, or its billing address when it has none. Only
-- the country code, the province code and the province's name are read from Shopify. Every sale
-- line of the order carries them too, so sales split by place without a join. Rows loaded before
-- this migration have none until their order is synced again.
alter table wh.shopify_orders
  add column country_code char(2) check (country_code ~ '^[A-Z]{2}$'),
  add column region_code text check (region_code ~ '^[A-Z0-9-]{1,10}$'),
  add column region text check (length(region) between 1 and 200);
alter table wh.shopify_sales
  add column country_code char(2) check (country_code ~ '^[A-Z]{2}$'),
  add column region_code text check (region_code ~ '^[A-Z0-9-]{1,10}$'),
  add column region text check (length(region) between 1 and 200);
