-- Organic social by traffic source (ADR 0022, amended at build): a re-cut of social_account_daily
-- by where the views came from and the kind of content watched. YouTube's traffic source report
-- returns every source and content type of a day, uncapped, so its views and watch minutes add up
-- exactly to the account's day. Never summed with social_account_daily and never a source of
-- totals. Restated over the same window as the account's days; partitioned by month on `date`.
create table wh.social_traffic_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  account_id text not null check (length(account_id) between 1 and 100),
  -- The platform's own source, lowercased: YouTube's yt_search, related_video, ext_url and so on.
  traffic_source text not null check (traffic_source ~ '^[a-z][a-z0-9_]{0,60}$'),
  -- video, short or live; story, or unspecified where the platform doesn't say.
  content_type text not null check (content_type ~ '^[a-z][a-z_]{0,30}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  video_views bigint check (video_views >= 0),
  watch_minutes numeric check (watch_minutes >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, account_id, traffic_source, content_type),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.social_traffic_daily enable row level security;
alter table wh.social_traffic_daily force row level security;
create policy workspace_isolation on wh.social_traffic_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_traffic_daily to backcast_system
  using (true) with check (true);

grant select, insert, delete on wh.social_traffic_daily to backcast_app, backcast_system;
