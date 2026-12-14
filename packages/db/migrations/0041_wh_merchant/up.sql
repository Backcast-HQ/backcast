-- Google Merchant Center (ADR 0022): free listing and Shopping performance from the Merchant API's
-- product_performance_view. Days are the Merchant Center account's (its zone is recorded on the
-- connection). Every marketing method is stored, but the catalog binds only ORGANIC (free
-- listings): ADS rows are the Shopping clicks Google Ads already reports, so binding them would
-- count them twice. Partitioned by month on `date` like every wh fact table; call
-- ensure_month_partitions before writing a window.

-- The catalogue as Merchant Center describes each offer now, so a renamed product or a moved
-- category shows on all history. Facts carry only the offer id: join with a left join.
create table wh.merchant_products (
  workspace_id uuid not null,
  connection_id uuid not null,
  offer_id text not null check (length(offer_id) between 1 and 200),
  title text,
  brand text,
  category_l1 text,
  category_l2 text,
  category_l3 text,
  category_l4 text,
  category_l5 text,
  product_type_l1 text,
  product_type_l2 text,
  product_type_l3 text,
  product_type_l4 text,
  product_type_l5 text,
  custom_label_0 text,
  custom_label_1 text,
  custom_label_2 text,
  custom_label_3 text,
  custom_label_4 text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, offer_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger merchant_products_updated_at before update on wh.merchant_products
  for each row execute function set_updated_at();

-- The account's totals per day, marketing method and customer country: what the listing metrics
-- bind to. Merchant Center offers conversions for free listings only, so an ADS or AFFILIATE row's
-- are null (not reported), never 0. Conversion value is a Price, in the currency it names; a
-- zero value may come without one. Google may split a combination by currency, so the currency
-- is part of the key: two currencies are two rows, never one sum.
create table wh.merchant_performance_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- Merchant Center's MarketingMethodEnum: ORGANIC (free listings), ADS (Shopping ads), AFFILIATE.
  -- Open, as Google adds values.
  marketing_method text not null check (marketing_method ~ '^[A-Z][A-Z_]{0,40}$'),
  -- ISO 3166-1 alpha-2, or ZZ where Google can't tell.
  customer_country char(2) not null check (customer_country ~ '^[A-Z]{2}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  -- Fractional: Google credits part of a conversion across clicks.
  conversions numeric check (conversions >= 0),
  conversion_value numeric(20, 6) check (conversion_value >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  constraint merchant_performance_daily_value_currency
    check (conversion_value is null or conversion_value = 0 or currency is not null),
  -- The currency as a key, '' where there's none: a primary key can't hold a null. A plain column
  -- kept equal by a check, because month partitions copy constraints but not generated columns.
  currency_key text not null check (currency_key = coalesce(currency, '')),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, marketing_method, customer_country, currency_key),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- A re-cut of merchant_performance_daily by offer: never summed with it, and never a source of
-- totals until Google documents whether it withholds low-volume products (ADR 0022).
create table wh.merchant_product_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  marketing_method text not null check (marketing_method ~ '^[A-Z][A-Z_]{0,40}$'),
  customer_country char(2) not null check (customer_country ~ '^[A-Z]{2}$'),
  offer_id text not null check (length(offer_id) between 1 and 200),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  conversions numeric check (conversions >= 0),
  conversion_value numeric(20, 6) check (conversion_value >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  constraint merchant_product_daily_value_currency
    check (conversion_value is null or conversion_value = 0 or currency is not null),
  currency_key text not null check (currency_key = coalesce(currency, '')),
  run_id uuid not null,
  primary key (
    workspace_id, connection_id, date, marketing_method, customer_country, offer_id, currency_key
  ),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.merchant_products enable row level security;
alter table wh.merchant_products force row level security;
create policy workspace_isolation on wh.merchant_products
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.merchant_products to backcast_system
  using (true) with check (true);

alter table wh.merchant_performance_daily enable row level security;
alter table wh.merchant_performance_daily force row level security;
create policy workspace_isolation on wh.merchant_performance_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.merchant_performance_daily to backcast_system
  using (true) with check (true);

alter table wh.merchant_product_daily enable row level security;
alter table wh.merchant_product_daily force row level security;
create policy workspace_isolation on wh.merchant_product_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.merchant_product_daily to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on wh.merchant_products to backcast_app, backcast_system;
grant select, insert, delete on wh.merchant_performance_daily, wh.merchant_product_daily
  to backcast_app, backcast_system;
