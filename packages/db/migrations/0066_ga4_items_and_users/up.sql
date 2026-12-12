-- Everything useful from GA4 (ADR 0033), part two: items, and users stored at their own period.
-- Partitioned by month on `date` like every wh fact table; call ensure_month_partitions before
-- writing a window.

-- GA4's item-scoped ecommerce counts and item revenue, per day, by the item's id, name, brand and
-- category. Not a re-cut of anything: GA4 won't pair an item with a session or channel, so its
-- measures never add into the sessions tables'. The tail past the connector's per-day cap, and
-- GA4's own "(other)" row, is one row with folded true and every key '(other)'.
create table wh.web_item_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  item_id text not null check (length(item_id) between 1 and 100),
  item_name text not null check (length(item_name) between 1 and 500),
  item_brand text not null check (length(item_brand) between 1 and 200),
  item_category text not null check (length(item_category) between 1 and 200),
  folded boolean not null default false check (folded = (item_id = '(other)')),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  items_viewed bigint not null check (items_viewed >= 0),
  items_added_to_cart bigint not null check (items_added_to_cart >= 0),
  items_checked_out bigint not null check (items_checked_out >= 0),
  items_purchased bigint not null check (items_purchased >= 0),
  item_revenue numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, item_id, item_name, item_brand, item_category),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- GA4's distinct users for a whole period: a day, an ISO week (dated its Monday) or a calendar
-- month (dated the 1st). Never summed across periods or across channel groups (ADR 0002): one
-- person on two days, or through two channels, is one user. A row with a null channel group is
-- the whole property's, not the sum of the groups'.
create table wh.web_users_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  channel_group text check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  active_users bigint not null check (active_users >= 0),
  total_users bigint not null check (total_users >= 0),
  returning_users bigint not null check (returning_users >= 0),
  run_id uuid not null,
  constraint web_users_daily_key
    unique nulls not distinct (workspace_id, connection_id, date, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

create table wh.web_users_weekly (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null check (extract(isodow from date) = 1),
  channel_group text check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  active_users bigint not null check (active_users >= 0),
  total_users bigint not null check (total_users >= 0),
  returning_users bigint not null check (returning_users >= 0),
  run_id uuid not null,
  constraint web_users_weekly_key
    unique nulls not distinct (workspace_id, connection_id, date, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

create table wh.web_users_monthly (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null check (extract(day from date) = 1),
  channel_group text check (length(channel_group) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  active_users bigint not null check (active_users >= 0),
  total_users bigint not null check (total_users >= 0),
  returning_users bigint not null check (returning_users >= 0),
  run_id uuid not null,
  constraint web_users_monthly_key
    unique nulls not distinct (workspace_id, connection_id, date, channel_group),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.web_item_daily enable row level security;
alter table wh.web_item_daily force row level security;
create policy workspace_isolation on wh.web_item_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_item_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_item_daily to backcast_app, backcast_system;

alter table wh.web_users_daily enable row level security;
alter table wh.web_users_daily force row level security;
create policy workspace_isolation on wh.web_users_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_users_daily to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_users_daily to backcast_app, backcast_system;

alter table wh.web_users_weekly enable row level security;
alter table wh.web_users_weekly force row level security;
create policy workspace_isolation on wh.web_users_weekly
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_users_weekly to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_users_weekly to backcast_app, backcast_system;

alter table wh.web_users_monthly enable row level security;
alter table wh.web_users_monthly force row level security;
create policy workspace_isolation on wh.web_users_monthly
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.web_users_monthly to backcast_system
  using (true) with check (true);
grant select, insert, delete on wh.web_users_monthly to backcast_app, backcast_system;
