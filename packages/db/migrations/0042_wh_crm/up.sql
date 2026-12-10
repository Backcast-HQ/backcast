-- HubSpot's CRM in the warehouse (ADR 0022): contacts as daily counts, deals as records, and the
-- deal pipelines' names. HubSpot marketing emails land in the existing email tables, which stop
-- requiring an attributed conversion, and HubSpot apps join the workspace's platform apps.

-- Contacts created per day in the brand's reporting zone, by lifecycle stage and original source
-- as they stand when read: HubSpot keeps no history of either on the search API. A count, never a
-- record per contact, so no personal data lands (ADR 0022, settled at acceptance).
create table wh.crm_contact_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- HubSpot's internal values (lead, marketingqualifiedlead, ORGANIC_SEARCH), '' where unset.
  lifecycle_stage text not null check (length(lifecycle_stage) <= 100),
  original_source text not null check (length(original_source) <= 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  contacts bigint not null check (contacts > 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, lifecycle_stage, original_source),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- One row per deal, replaced whole whenever HubSpot changes it, and removed when it's deleted.
-- Days are the brand's reporting zone at load time (report_tz): created on created_report_date,
-- closed on closed_report_date.
create table wh.crm_deals (
  workspace_id uuid not null,
  connection_id uuid not null,
  deal_id text not null check (deal_id ~ '^[0-9]{1,30}$'),
  created_at timestamptz not null,
  created_report_date date not null,
  closed_at timestamptz,
  closed_report_date date,
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  pipeline_id text not null check (length(pipeline_id) between 1 and 100),
  stage_id text not null check (length(stage_id) between 1 and 100),
  is_closed boolean not null,
  is_won boolean not null,
  -- amount_in_home_currency: the portal's company currency, so deals in two currencies add up.
  -- Null where the deal has no amount.
  amount numeric(20, 6) check (amount >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  -- hs_analytics_source as HubSpot stores it, '' where unset.
  original_source text not null check (length(original_source) <= 100),
  run_id uuid not null,
  constraint crm_deals_won_is_closed check (not is_won or is_closed),
  constraint crm_deals_closed_day check ((closed_at is null) = (closed_report_date is null)),
  constraint crm_deals_amount_currency check (amount is null or currency is not null),
  primary key (workspace_id, connection_id, deal_id, created_report_date),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (created_report_date);
create index crm_deals_closed on wh.crm_deals (workspace_id, connection_id, closed_report_date)
  where closed_report_date is not null;

-- Each pipeline stage's names, so a renamed stage shows its new name on every deal.
create table wh.crm_pipelines (
  workspace_id uuid not null,
  connection_id uuid not null,
  pipeline_id text not null check (length(pipeline_id) between 1 and 100),
  stage_id text not null check (length(stage_id) between 1 and 100),
  pipeline_label text not null,
  stage_label text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, pipeline_id, stage_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger crm_pipelines_updated_at before update on wh.crm_pipelines
  for each row execute function set_updated_at();

alter table wh.crm_contact_daily enable row level security;
alter table wh.crm_contact_daily force row level security;
create policy workspace_isolation on wh.crm_contact_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.crm_contact_daily to backcast_system
  using (true) with check (true);

alter table wh.crm_deals enable row level security;
alter table wh.crm_deals force row level security;
create policy workspace_isolation on wh.crm_deals
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.crm_deals to backcast_system
  using (true) with check (true);

alter table wh.crm_pipelines enable row level security;
alter table wh.crm_pipelines force row level security;
create policy workspace_isolation on wh.crm_pipelines
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.crm_pipelines to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on wh.crm_pipelines to backcast_app, backcast_system;
grant select, insert, delete on wh.crm_contact_daily, wh.crm_deals
  to backcast_app, backcast_system;

-- HubSpot attributes no orders to an email: its rows hold null (not attributed), never a false 0.
-- The loader keeps Klaviyo's filled; the table has no provider column for a check to read.
alter table wh.email_campaign_daily
  alter column conversion_metric_id drop not null,
  alter column conversions drop not null,
  alter column conversion_value drop not null,
  add constraint email_campaign_daily_conversions_together check (
    (conversion_metric_id is null) = (conversions is null)
    and (conversions is null) = (conversion_value is null)
  );

-- HubSpot apps (OAuth), any number per workspace, like Meta's: each with its client ID and its
-- secret sealed.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'google-ads'));
