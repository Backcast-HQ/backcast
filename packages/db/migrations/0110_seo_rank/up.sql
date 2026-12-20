-- SEO rank and domain facts (ADR 0022's Semrush section, as ADR 0036 changes it before it lands).
-- Named for the subject, not the provider: Semrush fills them first, Ahrefs later, each row
-- carrying its `provider`, so the two are never added together. A figure a provider doesn't
-- report is null: no data, not 0.

-- The keywords each rank tracker follows (a dimension): a Semrush Position Tracking campaign (one
-- location and device, so `location` is ''), or an Ahrefs project and device with the keyword's
-- `<country>:<location>`. Search volume is a property of the keyword, never summed over days.
-- Keyword text and tags are data, never instructions.
create table wh.rank_keywords (
  workspace_id uuid not null,
  connection_id uuid not null,
  tracking_id text not null check (length(tracking_id) between 1 and 200),
  location text not null default '' check (length(location) <= 200),
  keyword text not null check (length(keyword) between 1 and 500),
  tags text[] not null default '{}' check (cardinality(tags) <= 100),
  search_volume bigint check (search_volume >= 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, tracking_id, location, keyword),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger rank_keywords_updated_at before update on wh.rank_keywords
  for each row execute function set_updated_at();

-- Each tracked keyword's day: only days the tracker checked have rows. `position` is null outside
-- the top 100 (unranked is not 0 and not 101). Restated by delete and insert per connection and
-- window. Partitioned by month on date: call ensure_month_partitions before writing a window.
create table wh.rank_keyword_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  provider text not null check (provider in ('semrush', 'ahrefs')),
  tracking_id text not null check (length(tracking_id) between 1 and 200),
  location text not null default '' check (length(location) <= 200),
  keyword text not null check (length(keyword) between 1 and 500),
  position smallint check (position between 1 and 100),
  -- Semrush's visibility (its share of the clicks the top positions get); null for Ahrefs.
  visibility numeric check (visibility >= 0),
  estimated_traffic numeric check (estimated_traffic >= 0),
  landing_url text check (length(landing_url) <= 2000),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, tracking_id, location, keyword),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- A domain's search figures at month grain, as a level: the figure as of the month, dated the
-- 1st, never summed across months (ADR 0002). `market` is Semrush's regional database code, or the
-- two-letter country Ahrefs was asked for, or `all` for Ahrefs worldwide. `role` says whether the
-- domain is the brand's own or one of the competitors saved on the brand (ADR 0022, settled answer
-- 6): metrics read `own` rows, and competitor rows only by domain. Amounts are USD, as both
-- providers report them. Only complete months are written.
create table wh.seo_domain_monthly (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null check (date = date_trunc('month', date)::date),
  provider text not null check (provider in ('semrush', 'ahrefs')),
  domain text not null check (length(domain) between 3 and 253 and domain = lower(domain)),
  market text not null check (market ~ '^[a-z][a-z0-9-]{1,30}$'),
  role text not null check (role in ('own', 'competitor')),
  organic_keywords bigint check (organic_keywords >= 0),
  organic_traffic bigint check (organic_traffic >= 0),
  organic_traffic_cost numeric(20, 6) check (organic_traffic_cost >= 0),
  paid_keywords bigint check (paid_keywords >= 0),
  paid_traffic bigint check (paid_traffic >= 0),
  paid_traffic_cost numeric(20, 6) check (paid_traffic_cost >= 0),
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- Organic keywords by position (ADR 0036): Ahrefs' keywords-history; null for Semrush until its
  -- connector reads a source for them.
  organic_keywords_1_3 bigint check (organic_keywords_1_3 >= 0),
  organic_keywords_4_10 bigint check (organic_keywords_4_10 >= 0),
  organic_keywords_11_20 bigint check (organic_keywords_11_20 >= 0),
  organic_keywords_21_50 bigint check (organic_keywords_21_50 >= 0),
  organic_keywords_51_100 bigint check (organic_keywords_51_100 >= 0),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, domain, market),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- A domain's backlink profile at month grain, as of the month: live backlinks, referring domains,
-- and each provider's own score, which are different scales and never compared (Semrush's Authority
-- Score, Ahrefs' Domain Rating). Neither provider splits it by country, so no market.
create table wh.seo_backlinks_monthly (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null check (date = date_trunc('month', date)::date),
  provider text not null check (provider in ('semrush', 'ahrefs')),
  domain text not null check (length(domain) between 3 and 253 and domain = lower(domain)),
  role text not null check (role in ('own', 'competitor')),
  backlinks bigint check (backlinks >= 0),
  referring_domains bigint check (referring_domains >= 0),
  authority_score smallint check (authority_score between 0 and 100),
  domain_rating numeric(5, 2) check (domain_rating between 0 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  check (provider = 'semrush' or authority_score is null),
  check (provider = 'ahrefs' or domain_rating is null),
  primary key (workspace_id, connection_id, date, domain),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- The competitor domains saved on a brand (ADR 0022, settled answer 6): its SEO connections read
-- them beside the brand's own domain. Lowercase hosts, at most 10.
alter table brands
  add column seo_competitors text[] not null default '{}'
    check (cardinality(seo_competitors) <= 10);

alter table wh.rank_keywords enable row level security;
alter table wh.rank_keywords force row level security;
create policy workspace_isolation on wh.rank_keywords
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.rank_keywords to backcast_system using (true) with check (true);

alter table wh.rank_keyword_daily enable row level security;
alter table wh.rank_keyword_daily force row level security;
create policy workspace_isolation on wh.rank_keyword_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.rank_keyword_daily to backcast_system
  using (true) with check (true);

alter table wh.seo_domain_monthly enable row level security;
alter table wh.seo_domain_monthly force row level security;
create policy workspace_isolation on wh.seo_domain_monthly
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.seo_domain_monthly to backcast_system
  using (true) with check (true);

alter table wh.seo_backlinks_monthly enable row level security;
alter table wh.seo_backlinks_monthly force row level security;
create policy workspace_isolation on wh.seo_backlinks_monthly
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.seo_backlinks_monthly to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on wh.rank_keywords to backcast_app, backcast_system;
grant select, insert, delete on wh.rank_keyword_daily, wh.seo_domain_monthly,
  wh.seo_backlinks_monthly to backcast_app, backcast_system;
