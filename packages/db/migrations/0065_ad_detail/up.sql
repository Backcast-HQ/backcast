-- Ad platform detail below the campaign (ADR 0035): ad groups, ads and keywords with their names,
-- re-cuts of the campaign facts by ad group, ad, device, keyword and search term, conversion
-- actions by ad and by device, Google's search impression share as the counts behind it, and the
-- campaign-level counts the platforms report and Backcast dropped. Facts carry ids; names live in
-- the dimension tables, so a rename shows on all history. A count a platform doesn't report is
-- null, never 0 (ADR 0023). Fact tables are partitioned by month on `date`: call
-- ensure_month_partitions before writing a window.

-- More on the campaign facts. Google's all conversions, view-through conversions and cart data
-- revenue; LinkedIn's landing page clicks; video watch depth. Google reports quartiles as shares of
-- impressions, stored times the row's impressions, so they're numeric; every other platform's are
-- whole counts.
alter table wh.ad_campaign_daily
  add column all_conversions numeric(20, 6),
  add column all_conversions_value numeric(20, 6),
  add column view_through_conversions bigint check (view_through_conversions >= 0),
  add column cart_revenue numeric(20, 6),
  add column link_clicks bigint check (link_clicks >= 0),
  add column video_views_2s bigint check (video_views_2s >= 0),
  add column video_views_6s bigint check (video_views_6s >= 0),
  add column video_thruplays bigint check (video_thruplays >= 0),
  add column video_p25 numeric(20, 6) check (video_p25 >= 0),
  add column video_p50 numeric(20, 6) check (video_p50 >= 0),
  add column video_p75 numeric(20, 6) check (video_p75 >= 0),
  add column video_p100 numeric(20, 6) check (video_p100 >= 0);

-- LinkedIn's campaign group, by name.
alter table wh.ad_campaigns add column campaign_group text check (length(campaign_group) <= 500);

-- Ad groups: Google's ad groups and Performance Max asset groups (ad_group_type ASSET_GROUP),
-- Meta's ad sets, TikTok's and Choozle's ad groups.
create table wh.ad_groups (
  workspace_id uuid not null,
  connection_id uuid not null,
  ad_group_id text not null check (length(ad_group_id) between 1 and 100),
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  name text not null,
  status text,
  ad_group_type text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, ad_group_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger ad_groups_updated_at before update on wh.ad_groups
  for each row execute function set_updated_at();

-- Ads: Google's ad group ads, Meta's and TikTok's ads, LinkedIn's creatives. `final_url` is kept
-- without its query string and fragment, with a lowercase host.
create table wh.ads (
  workspace_id uuid not null,
  connection_id uuid not null,
  ad_id text not null check (length(ad_id) between 1 and 100),
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text check (length(ad_group_id) between 1 and 100),
  name text not null,
  status text,
  ad_type text check (ad_type ~ '^[A-Z][A-Z0-9_]{0,60}$'),
  final_url text check (length(final_url) <= 2000 and final_url !~ '[?#]'),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, ad_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger ads_updated_at before update on wh.ads
  for each row execute function set_updated_at();

-- Google's keyword criteria. A criterion id is unique only within its ad group.
create table wh.ad_keywords (
  workspace_id uuid not null,
  connection_id uuid not null,
  ad_group_id text not null check (length(ad_group_id) between 1 and 100),
  criterion_id text not null check (length(criterion_id) between 1 and 100),
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  text text not null check (length(text) between 1 and 500),
  match_type text not null check (match_type ~ '^[A-Z][A-Z_]{0,30}$'),
  status text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, ad_group_id, criterion_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger ad_keywords_updated_at before update on wh.ad_keywords
  for each row execute function set_updated_at();

-- Re-cuts of ad_campaign_daily (ADR 0002): the same spend cut finer, never summed with it.
-- Core measures on every one; ad groups and ads add the video counts, and devices video views.
-- Keywords and search terms are Search only, where no platform reports video, so they have none.

-- Per campaign, ad group and day.
create table wh.ad_group_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text not null check (length(ad_group_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  all_conversions numeric(20, 6),
  all_conversions_value numeric(20, 6),
  video_views bigint check (video_views >= 0),
  video_views_2s bigint check (video_views_2s >= 0),
  video_views_6s bigint check (video_views_6s >= 0),
  video_thruplays bigint check (video_thruplays >= 0),
  video_p25 numeric(20, 6) check (video_p25 >= 0),
  video_p50 numeric(20, 6) check (video_p50 >= 0),
  video_p75 numeric(20, 6) check (video_p75 >= 0),
  video_p100 numeric(20, 6) check (video_p100 >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, ad_group_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Per campaign, ad and day. LinkedIn's creatives have no ad group: null, so the key is a unique
-- constraint with nulls equal (as wh.web_geo_daily's, ADR 0031), not a primary key.
create table wh.ad_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text check (length(ad_group_id) between 1 and 100),
  ad_id text not null check (length(ad_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  all_conversions numeric(20, 6),
  all_conversions_value numeric(20, 6),
  video_views bigint check (video_views >= 0),
  video_views_2s bigint check (video_views_2s >= 0),
  video_views_6s bigint check (video_views_6s >= 0),
  video_thruplays bigint check (video_thruplays >= 0),
  video_p25 numeric(20, 6) check (video_p25 >= 0),
  video_p50 numeric(20, 6) check (video_p50 >= 0),
  video_p75 numeric(20, 6) check (video_p75 >= 0),
  video_p100 numeric(20, 6) check (video_p100 >= 0),
  run_id uuid not null,
  constraint ad_daily_key unique nulls not distinct
    (workspace_id, connection_id, date, campaign_id, ad_group_id, ad_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Per campaign, device and day. Device is Google's segments.device name; Meta's impression_device
-- maps into the same names.
create table wh.ad_device_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  device text not null check (device in ('MOBILE', 'DESKTOP', 'TABLET', 'CONNECTED_TV', 'OTHER')),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  all_conversions numeric(20, 6),
  all_conversions_value numeric(20, 6),
  video_views bigint check (video_views >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, device),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Per Google keyword and day.
create table wh.ad_keyword_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text not null check (length(ad_group_id) between 1 and 100),
  criterion_id text not null check (length(criterion_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  all_conversions numeric(20, 6),
  all_conversions_value numeric(20, 6),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, ad_group_id, criterion_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Per Google search term, the match type of the keyword that matched, and day. Capped per ad
-- group and day; the tail is one row with folded true and term '(other)', kept apart from anyone
-- who searched "(other)". Performance Max's terms have no ad group.
create table wh.ad_search_term_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text check (length(ad_group_id) between 1 and 100),
  search_term text not null check (length(search_term) between 1 and 1000),
  match_type text check (match_type ~ '^[A-Z][A-Z_]{0,30}$'),
  folded boolean not null default false
    check (not folded or (search_term = '(other)' and match_type is null)),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  all_conversions numeric(20, 6),
  all_conversions_value numeric(20, 6),
  run_id uuid not null,
  constraint ad_search_term_daily_key unique nulls not distinct
    (workspace_id, connection_id, date, campaign_id, ad_group_id, search_term, match_type, folded),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Conversion actions by ad (Meta, TikTok, LinkedIn) or by ad group with no ad (Google, Choozle),
-- classified as the campaign actions are (ADR 0016, 0032). A re-cut of the campaign actions.
create table wh.ad_detail_action_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text check (length(ad_group_id) between 1 and 100),
  ad_id text check (length(ad_id) between 1 and 100),
  action_id text not null check (length(action_id) between 1 and 300),
  action_category text not null check (action_category ~ '^[A-Z][A-Z_]{0,60}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  -- May be negative on a day, as on the campaign actions.
  conversions numeric(20, 6) not null,
  conversions_value numeric(20, 6) not null,
  run_id uuid not null,
  check (ad_group_id is not null or ad_id is not null),
  constraint ad_detail_action_daily_key unique nulls not distinct
    (workspace_id, connection_id, date, campaign_id, ad_group_id, ad_id, action_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Meta's conversion actions by campaign, device and day.
create table wh.ad_device_action_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  device text not null check (device in ('MOBILE', 'DESKTOP', 'TABLET', 'CONNECTED_TV', 'OTHER')),
  action_id text not null check (length(action_id) between 1 and 300),
  action_category text not null check (action_category ~ '^[A-Z][A-Z_]{0,60}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  conversions numeric(20, 6) not null,
  conversions_value numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, device, action_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Google's search impression share as the counts behind it, so the share over any range is a
-- ratio of sums: Search network impressions, the impressions Google estimates the ads were
-- eligible for (impressions / share), and those lost to budget and to rank (eligible x each lost
-- share). `capped` marks a row where Google sent a bound (0.0999, "under 10%", or 0.9001, "over
-- 90%") instead of a share. A campaign's own row has no ad group. Its own facts, not a re-cut:
-- its impressions are a subset of the campaign's and never bind to them.
create table wh.ad_search_share_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  ad_group_id text check (length(ad_group_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  impressions bigint not null check (impressions >= 0),
  eligible_impressions numeric(20, 6) not null check (eligible_impressions >= impressions),
  lost_budget_impressions numeric(20, 6) not null check (lost_budget_impressions >= 0),
  lost_rank_impressions numeric(20, 6) not null check (lost_rank_impressions >= 0),
  capped boolean not null,
  run_id uuid not null,
  constraint ad_search_share_daily_key unique nulls not distinct
    (workspace_id, connection_id, date, campaign_id, ad_group_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Row level security on every new table: the workspace's own rows, and every row to the system
-- role (ADR 0001, 0018). Facts are restated by delete and insert, never updated.
do $$
declare
  t text;
begin
  foreach t in array array[
    'ad_groups', 'ads', 'ad_keywords', 'ad_group_daily', 'ad_daily', 'ad_device_daily',
    'ad_keyword_daily', 'ad_search_term_daily', 'ad_detail_action_daily',
    'ad_device_action_daily', 'ad_search_share_daily'
  ] loop
    execute format('alter table wh.%I enable row level security', t);
    execute format('alter table wh.%I force row level security', t);
    execute format(
      'create policy workspace_isolation on wh.%I using (workspace_id = app_workspace_id()) '
      'with check (workspace_id = app_workspace_id())', t);
    execute format(
      'create policy system_all on wh.%I to backcast_system using (true) with check (true)', t);
  end loop;
end $$;

grant select, insert, update, delete on wh.ad_groups, wh.ads, wh.ad_keywords
  to backcast_app, backcast_system;
grant select, insert, delete on wh.ad_group_daily, wh.ad_daily, wh.ad_device_daily,
  wh.ad_keyword_daily, wh.ad_search_term_daily, wh.ad_detail_action_daily,
  wh.ad_device_action_daily, wh.ad_search_share_daily
  to backcast_app, backcast_system;

-- History already loaded gets the counts raw has held all along, with no call to either platform:
-- LinkedIn's landing page clicks and TikTok's 2-second, 6-second and 100% video counts. A sync's
-- restatement window would refill only its last weeks. The TikTok and LinkedIn mappings write the
-- same columns from this release on, so a restatement keeps them.
update wh.ad_campaign_daily d
set link_clicks = (r.payload ->> 'landingPageClicks')::bigint
from raw.records r
join connections c on c.workspace_id = r.workspace_id and c.id = r.connection_id
where c.provider = 'linkedin-ads'
  -- Spelled out so the planner reads only these connections' raw rows, by the primary key's prefix.
  and r.connection_id in (select id from connections where provider = 'linkedin-ads')
  and r.stream = 'campaign_report_daily'
  and r.payload ? 'landingPageClicks'
  and r.workspace_id = d.workspace_id
  and r.connection_id = d.connection_id
  and r.date = d.date
  and r.payload ->> 'campaignId' = d.campaign_id;

update wh.ad_campaign_daily d
set video_views_2s = (r.payload ->> 'videoWatched2s')::bigint,
    video_views_6s = (r.payload ->> 'videoWatched6s')::bigint,
    video_p100 = (r.payload ->> 'videoViewsP100')::numeric
from raw.records r
join connections c on c.workspace_id = r.workspace_id and c.id = r.connection_id
where c.provider = 'tiktok-ads'
  and r.connection_id in (select id from connections where provider = 'tiktok-ads')
  and r.stream = 'campaign_report_daily'
  and r.payload ? 'videoWatched2s'
  and r.workspace_id = d.workspace_id
  and r.connection_id = d.connection_id
  and r.date = d.date
  and r.payload ->> 'campaignId' = d.campaign_id;
