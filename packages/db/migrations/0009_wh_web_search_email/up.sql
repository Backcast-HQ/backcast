-- The rest of wh's first subjects (ADR 0002): GA4 sessions, Search Console and Klaviyo email.
-- Same rules as the ad tables: platform days with their source zone, one platform field per
-- measure, no stored rates, partitioned by month with RLS and grants on the parent only.

-- GA4 sessions per property day, by channel, source and medium: the web totals table.
create table wh.web_sessions_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- GA4's sessionDefaultChannelGroup, sessionSource and sessionMedium, as reported ('(not set)'
  -- included).
  channel_group text not null check (length(channel_group) between 1 and 100),
  source text not null check (length(source) between 1 and 300),
  medium text not null check (length(medium) between 1 and 300),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sessions bigint not null check (sessions >= 0),
  engaged_sessions bigint not null check (engaged_sessions >= 0),
  screen_page_views bigint not null check (screen_page_views >= 0),
  -- GA4 keyEvents (formerly conversions), every key event together: filter by type through
  -- web_key_event_daily. totalRevenue is in the property's currency and may be negative (refunds).
  key_events numeric(20, 6) not null check (key_events >= 0),
  total_revenue numeric(20, 6) not null,
  -- userEngagementDuration in seconds, so average engagement time is a ratio of sums.
  user_engagement_seconds bigint not null check (user_engagement_seconds >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, channel_group, source, medium),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- GA4 key events per day by event name and channel group: a re-cut of web_sessions_daily, so
-- conversions can be filtered by type (purchase apart from generate_lead). Never summed with it.
create table wh.web_key_event_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  channel_group text not null check (length(channel_group) between 1 and 100),
  -- GA4's eventName for an event marked as a key event (40 characters at most in GA4).
  event_name text not null check (length(event_name) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  key_events numeric(20, 6) not null check (key_events >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, channel_group, event_name),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Search Console web search per day and device: the organic search totals table. Days are
-- Pacific (source_tz America/Los_Angeles) and trail today by three days.
create table wh.search_device_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- Search Console's device: DESKTOP, MOBILE, TABLET.
  device text not null check (device in ('DESKTOP', 'MOBILE', 'TABLET')),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  -- position times impressions, so average position is a ratio of sums, never an average.
  position_impressions numeric(20, 6) not null check (position_impressions >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, device),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Search Console by query: a capped re-cut of search_device_daily. Never used for totals.
create table wh.search_query_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- The query as searched. The folded tail beyond the per-day cap is one row with folded true and
  -- query '(other)', kept apart from anyone who really searched "(other)".
  query text not null check (length(query) between 1 and 1000),
  folded boolean not null default false check (not folded or query = '(other)'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  -- position times impressions, so average position is a ratio of sums, never an average.
  position_impressions numeric(20, 6) not null check (position_impressions >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, query, folded),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Klaviyo campaigns and flows by id, so a rename applies to all history. Join with a left join.
create table wh.email_campaigns (
  workspace_id uuid not null,
  connection_id uuid not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  name text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, campaign_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger email_campaigns_updated_at before update on wh.email_campaigns
  for each row execute function set_updated_at();

create table wh.email_flows (
  workspace_id uuid not null,
  connection_id uuid not null,
  flow_id text not null check (length(flow_id) between 1 and 100),
  name text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, flow_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger email_flows_updated_at before update on wh.email_flows
  for each row execute function set_updated_at();

-- Klaviyo campaign sends per day and channel (email, SMS and push all land here). Campaigns and
-- flows are disjoint, so the two tables add up.
create table wh.email_campaign_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  -- Klaviyo's send_channel, lowercased: email, sms, mobile_push. Open, as Klaviyo adds channels;
  -- email reports filter on it.
  send_channel text not null check (send_channel ~ '^[a-z][a-z_]{0,40}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  recipients bigint not null check (recipients >= 0),
  delivered bigint not null check (delivered >= 0),
  bounced bigint not null check (bounced >= 0),
  -- Klaviyo's total counts, not its unique ones: a person unique on two days is one person over
  -- both, so uniques can't be summed across days (ADR 0002). Rates use these totals.
  opens bigint not null check (opens >= 0),
  clicks bigint not null check (clicks >= 0),
  unsubscribes bigint not null check (unsubscribes >= 0),
  -- Conversions on the account's chosen conversion metric (Placed Order by default), named by its
  -- Klaviyo metric id so a report filters conversions by type.
  conversion_metric_id text not null check (length(conversion_metric_id) between 1 and 100),
  conversions bigint not null check (conversions >= 0),
  conversion_value numeric(20, 6) not null check (conversion_value >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, send_channel),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Klaviyo flow sends per day and channel: one flow can send email and SMS on the same day. A
-- flow-day with no sends has no row: no rows means no data.
create table wh.email_flow_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  flow_id text not null check (length(flow_id) between 1 and 100),
  -- Klaviyo's send_channel, lowercased: email, sms, mobile_push. Open, as Klaviyo adds channels;
  -- email reports filter on it.
  send_channel text not null check (send_channel ~ '^[a-z][a-z_]{0,40}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  recipients bigint not null check (recipients >= 0),
  delivered bigint not null check (delivered >= 0),
  bounced bigint not null check (bounced >= 0),
  -- Klaviyo's total counts, not its unique ones: a person unique on two days is one person over
  -- both, so uniques can't be summed across days (ADR 0002). Rates use these totals.
  opens bigint not null check (opens >= 0),
  clicks bigint not null check (clicks >= 0),
  unsubscribes bigint not null check (unsubscribes >= 0),
  -- Conversions on the account's chosen conversion metric (Placed Order by default), named by its
  -- Klaviyo metric id so a report filters conversions by type.
  conversion_metric_id text not null check (length(conversion_metric_id) between 1 and 100),
  conversions bigint not null check (conversions >= 0),
  conversion_value numeric(20, 6) not null check (conversion_value >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, flow_id, send_channel),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.web_sessions_daily enable row level security;
alter table wh.web_sessions_daily force row level security;
create policy workspace_isolation on wh.web_sessions_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.web_key_event_daily enable row level security;
alter table wh.web_key_event_daily force row level security;
create policy workspace_isolation on wh.web_key_event_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.search_device_daily enable row level security;
alter table wh.search_device_daily force row level security;
create policy workspace_isolation on wh.search_device_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.search_query_daily enable row level security;
alter table wh.search_query_daily force row level security;
create policy workspace_isolation on wh.search_query_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.email_campaigns enable row level security;
alter table wh.email_campaigns force row level security;
create policy workspace_isolation on wh.email_campaigns
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.email_flows enable row level security;
alter table wh.email_flows force row level security;
create policy workspace_isolation on wh.email_flows
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.email_campaign_daily enable row level security;
alter table wh.email_campaign_daily force row level security;
create policy workspace_isolation on wh.email_campaign_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.email_flow_daily enable row level security;
alter table wh.email_flow_daily force row level security;
create policy workspace_isolation on wh.email_flow_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on wh.email_campaigns, wh.email_flows
  to backcast_app, backcast_system;
grant select, insert, delete on wh.web_sessions_daily, wh.web_key_event_daily, wh.search_device_daily,
  wh.search_query_daily, wh.email_campaign_daily, wh.email_flow_daily
  to backcast_app, backcast_system;
