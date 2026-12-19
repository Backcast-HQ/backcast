-- Subscriptions from Recharge in the warehouse (ADR 0048): subscriptions and charges as records,
-- the products they name, and a daily snapshot of the active ones. Nothing about a customer lands:
-- no customer, address or order id, and no free text but the reason a customer picked.

-- One row per subscription, replaced whole whenever Recharge changes it and removed when it's
-- deleted. Days are the brand's reporting zone at load time (report_tz): created on
-- created_report_date, canceled on canceled_report_date. Kept whole under retention, as CRM deals
-- are: a subscription created years ago and canceled today counts on today.
create table wh.subscriptions (
  workspace_id uuid not null,
  connection_id uuid not null,
  subscription_id text not null check (subscription_id ~ '^[0-9]{1,30}$'),
  created_at timestamptz not null,
  created_report_date date not null,
  canceled_at timestamptz,
  canceled_report_date date,
  -- Recharge's own values. Expired subscriptions have no expiry date.
  status text not null check (status in ('active', 'cancelled', 'expired')),
  -- The reason the customer picked, trimmed and capped; null where none.
  cancellation_reason text check (length(cancellation_reason) between 1 and 200),
  -- The store platform's product and variant ids, '' where Recharge has none.
  product_id text not null check (length(product_id) <= 100),
  variant_id text not null check (length(variant_id) <= 100),
  interval_unit text not null check (interval_unit in ('day', 'week', 'month')),
  interval_frequency integer not null check (interval_frequency > 0),
  is_prepaid boolean not null,
  -- Before discounts, tax and shipping, for one unit, in the subscription's presentment currency.
  price numeric(20, 6) not null check (price >= 0),
  quantity integer not null check (quantity >= 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  run_id uuid not null,
  constraint subscriptions_canceled_day check ((canceled_at is null) = (canceled_report_date is null)),
  primary key (workspace_id, connection_id, subscription_id, created_report_date),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (created_report_date);
create index subscriptions_canceled on wh.subscriptions
  (workspace_id, connection_id, canceled_report_date)
  where canceled_report_date is not null;

-- Each product and variant's names, so a rename shows on every subscription and snapshot day.
create table wh.subscription_products (
  workspace_id uuid not null,
  connection_id uuid not null,
  product_id text not null check (length(product_id) <= 100),
  variant_id text not null check (length(variant_id) <= 100),
  title text not null,
  variant_title text not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, product_id, variant_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger subscription_products_updated_at before update on wh.subscription_products
  for each row execute function set_updated_at();

-- One row per charge that took money (success, refunded, partially refunded), replaced whole when
-- Recharge changes it: a refund months later reaches the charge's own day. Amounts are as Recharge
-- reports them, in the charge's currency; net figures are computed when read.
create table wh.subscription_charges (
  workspace_id uuid not null,
  connection_id uuid not null,
  charge_id text not null check (charge_id ~ '^[0-9]{1,30}$'),
  processed_at timestamptz not null,
  report_date date not null,
  charge_type text not null check (charge_type in ('checkout', 'recurring')),
  status text not null check (status in ('success', 'refunded', 'partially_refunded')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_price numeric(20, 6) not null check (subtotal_price >= 0),
  total_discounts numeric(20, 6) not null check (total_discounts >= 0),
  total_tax numeric(20, 6) not null check (total_tax >= 0),
  shipping numeric(20, 6) not null check (shipping >= 0),
  total_refunds numeric(20, 6) not null check (total_refunds >= 0),
  total_price numeric(20, 6) not null check (total_price >= 0),
  -- Line items' total_price less tax_due, summed by purchase_item_type.
  subscription_lines numeric(20, 6) not null check (subscription_lines >= 0),
  onetime_lines numeric(20, 6) not null check (onetime_lines >= 0),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, charge_id, report_date),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (report_date);

-- The active subscriptions as each run read them, counted by product, interval and currency, on
-- the brand's reporting day of the read (ADR 0002's snapshot grain). The last run of a day
-- replaces its rows; a day no run read has none, which is no data, never 0.
create table wh.subscription_snapshot (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  product_id text not null check (length(product_id) <= 100),
  interval_unit text not null check (interval_unit in ('day', 'week', 'month')),
  interval_frequency integer not null check (interval_frequency > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  active_subscriptions bigint not null check (active_subscriptions > 0),
  active_quantity bigint not null check (active_quantity >= 0),
  -- price * quantity summed, in currency.
  active_price numeric(20, 6) not null check (active_price >= 0),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, product_id, interval_unit, interval_frequency,
    currency),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

alter table wh.subscriptions enable row level security;
alter table wh.subscriptions force row level security;
create policy workspace_isolation on wh.subscriptions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.subscriptions to backcast_system
  using (true) with check (true);

alter table wh.subscription_products enable row level security;
alter table wh.subscription_products force row level security;
create policy workspace_isolation on wh.subscription_products
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.subscription_products to backcast_system
  using (true) with check (true);

alter table wh.subscription_charges enable row level security;
alter table wh.subscription_charges force row level security;
create policy workspace_isolation on wh.subscription_charges
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.subscription_charges to backcast_system
  using (true) with check (true);

alter table wh.subscription_snapshot enable row level security;
alter table wh.subscription_snapshot force row level security;
create policy workspace_isolation on wh.subscription_snapshot
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.subscription_snapshot to backcast_system
  using (true) with check (true);

grant select, insert, update, delete on wh.subscription_products to backcast_app, backcast_system;
grant select, insert, delete on wh.subscriptions, wh.subscription_charges,
  wh.subscription_snapshot to backcast_app, backcast_system;

-- drop_expired_partition refuses wh.subscriptions as well as wh.crm_deals, as the retention job's
-- own list does: subscriptions are kept whole. Otherwise as 0049.
create or replace function public.drop_expired_partition(partition_name text, cutoff date)
  returns table (parent text, range_from date, range_to date, row_estimate bigint)
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
  -- pg_get_expr writes bounds in the session's date style: fix it so the check below is exact.
  set datestyle = 'ISO, YMD'
  -- Detaching needs the parent to itself for a moment, and while it waits every later read and
  -- write of the table queues behind it: give up after two seconds (55P03) and let the job retry,
  -- rather than stall dashboards behind a long read. DETACH ... CONCURRENTLY would need no such
  -- lock, but can't run inside a function or a transaction.
  set lock_timeout = '2s'
as $$
declare
  schema_name text;
  table_name text;
  part_oid oid;
  estimate bigint;
  bound text;
  parent_oid oid;
  parent_name text;
  month date;
  floor_cutoff date;
begin
  if partition_name is null
     or partition_name !~ '^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*_p[0-9]{6}$' then
    raise exception 'not a schema-qualified monthly partition name: %', partition_name;
  end if;
  schema_name := pg_catalog.split_part(partition_name, '.', 1);
  table_name := pg_catalog.split_part(partition_name, '.', 2);
  if schema_name not in ('raw', 'wh', 'agg') then
    raise exception '% is not in a warehouse schema', partition_name;
  end if;

  -- reltuples is -1 for a table never vacuumed or analyzed: the estimate is unknown (null).
  select c.oid,
         case when c.reltuples < 0 then null else c.reltuples::bigint end,
         pg_catalog.pg_get_expr(c.relpartbound, c.oid)
    into part_oid, estimate, bound
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = schema_name and c.relname = table_name and c.relkind = 'r'
      and c.relispartition;
  if part_oid is null then
    raise exception '% is not a partition', partition_name;
  end if;

  select p.oid, p.relname into parent_oid, parent_name
    from pg_catalog.pg_inherits i
    join pg_catalog.pg_class p on p.oid = i.inhparent
    join pg_catalog.pg_namespace pn on pn.oid = p.relnamespace
    where i.inhrelid = part_oid and p.relkind = 'p' and pn.nspname = schema_name;
  if parent_oid is null
     or table_name <> parent_name || '_p' || pg_catalog.right(table_name, 6) then
    raise exception '% is not a monthly partition of a warehouse table', partition_name;
  end if;

  -- CRM deals and subscriptions are kept whole (ADR 0025, amended at build; ADR 0048): each counts
  -- on the day it was created and closes or is canceled months later, so no month of them is ever
  -- dropped.
  if schema_name = 'wh' and parent_name in ('crm_deals', 'subscriptions') then
    raise exception '% is kept whole: retention never drops it', partition_name;
  end if;

  month := pg_catalog.to_date(pg_catalog.right(table_name, 6), 'YYYYMM');
  if pg_catalog.to_char(month, 'YYYYMM') <> pg_catalog.right(table_name, 6)
     or bound is distinct from pg_catalog.format('FOR VALUES FROM (%L) TO (%L)',
       month, (month + interval '1 month')::date) then
    raise exception '% does not hold exactly the month its name says', partition_name;
  end if;

  floor_cutoff := (pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')
    - interval '12 months')::date;
  if cutoff is null or cutoff > floor_cutoff then
    raise exception 'cutoff % would drop inside the 13 months always kept (from %)',
      cutoff, floor_cutoff;
  end if;
  if (month + interval '1 month')::date > cutoff then
    raise exception '% is not entirely before %', partition_name, cutoff;
  end if;

  -- Takes turns with ensure_month_partitions on the same parent, which takes this lock too.
  perform pg_catalog.pg_advisory_xact_lock(parent_oid::bigint);
  -- Detach first: dropping the table that's left then touches only it, not the parent. Both are
  -- catalog changes of a few milliseconds, and the files go when the transaction commits.
  execute pg_catalog.format('alter table %I.%I detach partition %I.%I',
    schema_name, parent_name, schema_name, table_name);
  execute pg_catalog.format('drop table %I.%I', schema_name, table_name);

  parent := schema_name || '.' || parent_name;
  range_from := month;
  range_to := (month + interval '1 month')::date;
  row_estimate := estimate;
  return next;
end;
$$;
