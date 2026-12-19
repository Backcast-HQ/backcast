-- Organic post snapshots (ADR 0052): a post's lifetime counters as read on one day, so every post
-- can be measured at the same age (its numbers 1, 7 or 30 days after publishing). One row per post
-- per day read: daily for a post's first 30 days, then on days 60 and 90; a post older than 90 days
-- when first read gets one row at its real age. Append-only: a day is never backfilled, and
-- re-reading a day replaces that day's row (delete and insert per connection and window of
-- snapshot_date, as every wh load does). A counter the platform doesn't report is null, never 0.
-- Never summed with wh.social_account_daily (a post's numbers are part of the account's), nor
-- with itself across snapshot dates (each row is a running total). Partitioned by month on
-- snapshot_date: call ensure_month_partitions before writing a window.
create table wh.social_post_snapshot (
  workspace_id uuid not null,
  connection_id uuid not null,
  account_id text not null check (length(account_id) between 1 and 100),
  post_id text not null check (length(post_id) between 1 and 200 and post_id <> '(other)'),
  snapshot_date date not null,
  -- The day the post was published and its whole days of age on snapshot_date, both in the
  -- source's zone (source_tz).
  published_date date not null,
  age_days integer not null check (age_days >= 0),
  check (snapshot_date - published_date = age_days),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  -- The social_account_daily measures a post has, as lifetime counters, plus reach (people the
  -- post reached, never added across posts or dates as people).
  impressions bigint check (impressions >= 0),
  views bigint check (views >= 0),
  reach bigint check (reach >= 0),
  video_views bigint check (video_views >= 0),
  watch_minutes numeric check (watch_minutes >= 0),
  clicks bigint check (clicks >= 0),
  likes bigint check (likes >= 0),
  comments bigint check (comments >= 0),
  shares bigint check (shares >= 0),
  saves bigint check (saves >= 0),
  platform_engagements bigint check (platform_engagements >= 0),
  followers_gained bigint check (followers_gained >= 0),
  followers_lost bigint check (followers_lost >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, post_id, snapshot_date),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (snapshot_date);

-- Post metrics read a post's row at one age, by the day it was published.
create index social_post_snapshot_age on wh.social_post_snapshot
  (connection_id, age_days, published_date);

-- The workspace's own rows, and every row to the system role (ADR 0001, 0018).
alter table wh.social_post_snapshot enable row level security;
alter table wh.social_post_snapshot force row level security;
create policy workspace_isolation on wh.social_post_snapshot
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_post_snapshot to backcast_system
  using (true) with check (true);

grant select, insert, delete on wh.social_post_snapshot to backcast_app, backcast_system;
