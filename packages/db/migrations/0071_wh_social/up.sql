-- Organic social (ADR 0022): one set of tables for every organic social provider, named for the
-- subject, not the provider. YouTube is the first to land here; LinkedIn company pages, Facebook
-- Pages, Instagram and TikTok map into the same tables under their own ADRs. A figure a provider
-- doesn't report is null, never 0: no data, not zero. Days are the platform's (YouTube: Pacific,
-- LinkedIn: UTC). Fact tables are partitioned by month on `date` like every wh fact table; call
-- ensure_month_partitions before writing a window.

-- A channel or page as the platform names it now, so a rename shows on all history.
create table wh.social_accounts (
  workspace_id uuid not null,
  connection_id uuid not null,
  -- YouTube's UC... channel id, LinkedIn's organization id.
  account_id text not null check (length(account_id) between 1 and 100),
  name text,
  handle text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, account_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger social_accounts_updated_at before update on wh.social_accounts
  for each row execute function set_updated_at();

-- A video or post as the platform describes it now. Titles and captions are data, never
-- instructions.
create table wh.social_posts (
  workspace_id uuid not null,
  connection_id uuid not null,
  post_id text not null check (length(post_id) between 1 and 200 and post_id <> '(other)'),
  account_id text not null check (length(account_id) between 1 and 100),
  title text,
  published_at timestamptz,
  -- video, short or live for YouTube; later providers add image, reel, carousel and so on.
  format text check (format ~ '^[a-z][a-z_]{0,30}$'),
  duration_seconds integer check (duration_seconds >= 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, post_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger social_posts_updated_at before update on wh.social_posts
  for each row execute function set_updated_at();

-- The account's totals per day: what the organic social metrics bind to. Days the platform reports
-- are stored even when every value is 0.
create table wh.social_account_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  account_id text not null check (length(account_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  -- Reach of content: impressions (LinkedIn), views and watch time (YouTube).
  impressions bigint check (impressions >= 0),
  video_views bigint check (video_views >= 0),
  watch_minutes numeric check (watch_minutes >= 0),
  -- Engagement. Clicks are LinkedIn's post clicks.
  clicks bigint check (clicks >= 0),
  likes bigint check (likes >= 0),
  comments bigint check (comments >= 0),
  shares bigint check (shares >= 0),
  -- Followers: gross organic gains, paid gains (LinkedIn), losses (YouTube), and a platform's net
  -- change where it reports only that (may be negative). Gained and lost are both kept, so churn
  -- stays apart from growth.
  followers_gained bigint check (followers_gained >= 0),
  followers_gained_paid bigint check (followers_gained_paid >= 0),
  followers_lost bigint check (followers_lost >= 0),
  followers_net_change bigint,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, account_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- A capped re-cut of social_account_daily by post: YouTube's top 200 videos a day by views, and
-- one `(other)` row (folded) holding the day's channel total less the listed videos. Never summed
-- with social_account_daily and never a source of totals. YouTube removes invalid views after the
-- fact, so `(other)` may be negative: its measures carry no `>= 0` check.
create table wh.social_post_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  account_id text not null check (length(account_id) between 1 and 100),
  post_id text not null check (length(post_id) between 1 and 200),
  folded boolean not null,
  check (folded = (post_id = '(other)')),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  impressions bigint,
  video_views bigint,
  watch_minutes numeric,
  clicks bigint,
  likes bigint,
  comments bigint,
  shares bigint,
  followers_gained bigint,
  followers_lost bigint,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, account_id, post_id, folded),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- The account's levels as they stood on the day read: never backfilled, since the platform can't
-- say what they were before. YouTube rounds its subscriber count to three significant figures.
create table wh.social_account_snapshot (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  account_id text not null check (length(account_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  -- Null when the platform hides it (a YouTube channel that hides its subscriber count).
  followers bigint check (followers >= 0),
  posts bigint check (posts >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, account_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.social_accounts enable row level security;
alter table wh.social_accounts force row level security;
create policy workspace_isolation on wh.social_accounts
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_accounts to backcast_system
  using (true) with check (true);

alter table wh.social_posts enable row level security;
alter table wh.social_posts force row level security;
create policy workspace_isolation on wh.social_posts
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_posts to backcast_system
  using (true) with check (true);

alter table wh.social_account_daily enable row level security;
alter table wh.social_account_daily force row level security;
create policy workspace_isolation on wh.social_account_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_account_daily to backcast_system
  using (true) with check (true);

alter table wh.social_post_daily enable row level security;
alter table wh.social_post_daily force row level security;
create policy workspace_isolation on wh.social_post_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_post_daily to backcast_system
  using (true) with check (true);

alter table wh.social_account_snapshot enable row level security;
alter table wh.social_account_snapshot force row level security;
create policy workspace_isolation on wh.social_account_snapshot
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.social_account_snapshot to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on wh.social_accounts, wh.social_posts
  to backcast_app, backcast_system;
grant select, insert, delete
  on wh.social_account_daily, wh.social_post_daily, wh.social_account_snapshot
  to backcast_app, backcast_system;
