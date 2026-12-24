-- Affiliate results (ADR 0056). Named for the subject, not the network: Impact.com fills them
-- first, and Awin can fill them once a real account confirms its fields. Each network is its own
-- source: nothing here is added to Shopify's revenue or an ad platform's spend (ADR 0042). Days are
-- the brand's reporting days: the connection takes the brand's zone, and each action's event
-- instant is bucketed into it (ADR 0028). Partners are a dimension, never efforts (ADR 0056, 7).

-- Actions (conversions a partner is credited with) per day, partner, state and currency: the
-- count, the sale amount and the commission, each summed. A row holds each action's state as of the
-- latest sync: every sync re-reads the trailing window by event date and replaces those days, so an
-- approval or reversal moves an action between states on its original day. A day with no actions
-- has no row. Partitioned by month on date: call ensure_month_partitions before writing a window.
create table wh.affiliate_action_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  partner_id text not null check (length(partner_id) between 1 and 100),
  -- Awin's `declined` and `deleted` both land as `reversed`.
  state text not null check (state in ('pending', 'approved', 'reversed')),
  -- In the key: a partner's actions on two campaigns can come in two currencies, never summed raw.
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  actions bigint not null check (actions > 0),
  sale_amount numeric(20, 6) not null,
  commission numeric(20, 6) not null,
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, partner_id, state, currency),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Clicks per day and partner, on the network's report day. A network or day with no click numbers
-- has no row: no data, never 0.
create table wh.affiliate_click_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  partner_id text not null check (length(partner_id) between 1 and 100),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  clicks bigint not null check (clicks >= 0),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, partner_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Each partner's name as the network last gave it (a dimension), so a rename shows on all history.
create table wh.affiliate_partners (
  workspace_id uuid not null,
  connection_id uuid not null,
  partner_id text not null check (length(partner_id) between 1 and 100),
  name text not null check (length(name) <= 500),
  run_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, partner_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger affiliate_partners_updated_at before update on wh.affiliate_partners
  for each row execute function set_updated_at();

alter table wh.affiliate_action_daily enable row level security;
alter table wh.affiliate_action_daily force row level security;
create policy workspace_isolation on wh.affiliate_action_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.affiliate_action_daily to backcast_system
  using (true) with check (true);

alter table wh.affiliate_click_daily enable row level security;
alter table wh.affiliate_click_daily force row level security;
create policy workspace_isolation on wh.affiliate_click_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.affiliate_click_daily to backcast_system
  using (true) with check (true);

alter table wh.affiliate_partners enable row level security;
alter table wh.affiliate_partners force row level security;
create policy workspace_isolation on wh.affiliate_partners
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.affiliate_partners to backcast_system using (true) with check (true);

grant select, insert, update, delete on wh.affiliate_partners to backcast_app, backcast_system;
grant select, insert, delete on wh.affiliate_action_daily, wh.affiliate_click_daily
  to backcast_app, backcast_system;
