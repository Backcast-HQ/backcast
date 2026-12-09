-- The wh warehouse schema (ADR 0002), starting with ad platforms and FX rates. Facts keep the
-- platform's day, source zone and currency; a measure maps to exactly one platform field; rates
-- are never stored. Fact tables are partitioned by month like raw.records, with RLS and grants on
-- the parent only.

create schema wh;
grant usage on schema wh to backcast_app, backcast_system;

-- Daily exchange rates: reference data shared by every workspace (ADR 0001 appendix). One rate
-- converts an amount in `base` into `quote` on `date`. Filled by a system job for every calendar
-- day, carrying the last published rate over weekends and holidays (source says which), so a
-- fact always joins on its own date. Read-only to the app.
create table wh.fx_rates (
  date date not null,
  base char(3) not null check (base ~ '^[A-Z]{3}$'),
  quote char(3) not null check (quote ~ '^[A-Z]{3}$' and quote <> base),
  rate numeric(20, 10) not null check (rate > 0),
  source text not null check (length(source) between 1 and 40),
  primary key (date, base, quote)
);
alter table wh.fx_rates enable row level security;
alter table wh.fx_rates force row level security;
create policy reference_read on wh.fx_rates for select using (true);
grant select on wh.fx_rates to backcast_app;
grant select, insert, update, delete on wh.fx_rates to backcast_system;
-- backcast_system has BYPASSRLS, so the read-only policy doesn't limit the job that fills it.

-- Ad campaigns as the platform names them now. Facts carry only the id, so a rename shows on all
-- history. Facts can land before their campaign does, so join facts to names with a left join.
create table wh.ad_campaigns (
  workspace_id uuid not null,
  connection_id uuid not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  name text not null,
  status text,
  -- The platform's own type: Google's advertising_channel_type, Meta's objective.
  campaign_type text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, campaign_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger ad_campaigns_updated_at before update on wh.ad_campaigns
  for each row execute function set_updated_at();

-- Campaign totals per platform day: the totals table every paid metric binds to.
create table wh.ad_campaign_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  -- The zone `date` is in (the ad account's) and the currency amounts are in.
  source_tz text not null check (source_tz ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$' or source_tz = 'UTC'),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  spend numeric(20, 6) not null check (spend >= 0),
  -- Platform-reported totals where the platform has one field for them (Google's
  -- metrics.conversions and conversions_value); null where it doesn't (Meta). Conversion types
  -- come from wh.ad_conversion_action_daily, never from these. Conversions may be negative on a
  -- day: platforms report retractions and adjustments that way.
  conversions numeric(20, 6),
  conversions_value numeric(20, 6),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Conversion actions as the platform names them now, keyed by its stable id, so a renamed action
-- keeps one history and two actions with one name stay apart.
create table wh.ad_conversion_actions (
  workspace_id uuid not null,
  connection_id uuid not null,
  -- Google's conversion action resource id; Meta's action type (offsite_conversion.fb_pixel_purchase)
  -- or custom conversion id; '(other)' for an unclassified remainder.
  action_id text not null check (length(action_id) between 1 and 300),
  name text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, action_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger ad_conversion_actions_updated_at before update on wh.ad_conversion_actions
  for each row execute function set_updated_at();

-- Conversions by action, a re-cut of the campaign totals (ADR 0002): never summed with them.
-- Google returns no cost alongside actions, and Meta's are classified into Google's category
-- names, so one conversion-type rule set covers both.
create table wh.ad_conversion_action_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  campaign_id text not null check (length(campaign_id) between 1 and 100),
  action_id text not null check (length(action_id) between 1 and 300),
  -- Google's ConversionActionCategory name: PURCHASE, LEAD, SUBMIT_LEAD_FORM, ...
  action_category text not null check (action_category ~ '^[A-Z][A-Z_]{0,60}$'),
  source_tz text not null check (source_tz ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$' or source_tz = 'UTC'),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  -- May be negative on a day, as on the campaign totals.
  conversions numeric(20, 6) not null,
  conversions_value numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, campaign_id, action_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.ad_campaigns enable row level security;
alter table wh.ad_campaigns force row level security;
create policy workspace_isolation on wh.ad_campaigns
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.ad_conversion_actions enable row level security;
alter table wh.ad_conversion_actions force row level security;
create policy workspace_isolation on wh.ad_conversion_actions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.ad_campaign_daily enable row level security;
alter table wh.ad_campaign_daily force row level security;
create policy workspace_isolation on wh.ad_campaign_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.ad_conversion_action_daily enable row level security;
alter table wh.ad_conversion_action_daily force row level security;
create policy workspace_isolation on wh.ad_conversion_action_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on wh.ad_campaigns, wh.ad_conversion_actions
  to backcast_app, backcast_system;
-- Facts are restated by delete and insert, never updated.
grant select, insert, delete on wh.ad_campaign_daily, wh.ad_conversion_action_daily
  to backcast_app, backcast_system;
