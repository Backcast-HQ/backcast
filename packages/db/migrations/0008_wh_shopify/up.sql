-- Shopify's sales model (ADR 0002). Money comes from sale lines on each order's sales agreements,
-- not from orders: a return is a negative sale on the day it happens, and every order counts,
-- cancelled and refunded included. Unlike other facts, these carry the instant and a report_date
-- in the client's reporting zone, and are restated by order rather than by date window.

-- One row per sale line, as Shopify's Sale interface reports it. Each measure is one Sale field;
-- gross sales, discounts, returns, taxes and net sales are composed in the semantic layer from
-- these columns, line_type and action_type.
create table wh.shopify_sales (
  workspace_id uuid not null,
  connection_id uuid not null,
  report_date date not null,
  sale_id text not null check (length(sale_id) between 1 and 100),
  order_id text not null check (length(order_id) between 1 and 100),
  happened_at timestamptz not null,
  -- The zone report_date was computed in. A client changing zone makes rows with the old zone
  -- stale; a job recomputes them and rebuilds agg.
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  -- The shop's currency (Shopify reports sales in shop money).
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  -- Sale.actionType and Sale.lineType, lowercased and stored verbatim: order, return, update;
  -- product, shipping, tip, duty, fee, gift_card, additional_fee, adjustment. Shopify adds values
  -- in new API versions (write-offs), so these are open: the semantic layer decides what counts.
  action_type text not null check (action_type ~ '^[a-z][a-z_]{0,40}$'),
  line_type text not null check (line_type ~ '^[a-z][a-z_]{0,40}$'),
  quantity integer,
  total_amount numeric(20, 6) not null,
  total_discount_before_taxes numeric(20, 6) not null,
  total_tax numeric(20, 6) not null,
  run_id uuid not null,
  -- report_date is happened_at's day in report_tz, never a day computed in another zone.
  check (report_date = (happened_at at time zone report_tz)::date),
  primary key (workspace_id, connection_id, report_date, sale_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (report_date);

-- Restating an order deletes every one of its rows by order_id, whatever day they fall on, then
-- inserts. The key includes report_date (the partition key), so only that delete keeps a sale
-- from being stored twice after a zone change moves its day.
create index shopify_sales_order_idx on wh.shopify_sales (workspace_id, connection_id, order_id);

-- One row per order, for order counts and customer mix. Test orders are never loaded.
create table wh.shopify_orders (
  workspace_id uuid not null,
  connection_id uuid not null,
  report_date date not null,
  order_id text not null check (length(order_id) between 1 and 100),
  processed_at timestamptz not null,
  report_tz text not null check (public.is_time_zone_name(report_tz)),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  cancelled_at timestamptz,
  -- Where the order came from (Order.sourceName): web, pos, an app's id.
  source_name text,
  -- A keyed hash of the Shopify customer id, never the id or any contact detail, so new and
  -- returning customers can be told apart. Null for guest checkouts.
  customer_key text check (customer_key ~ '^[0-9a-f]{64}$'),
  run_id uuid not null,
  check (report_date = (processed_at at time zone report_tz)::date),
  primary key (workspace_id, connection_id, report_date, order_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (report_date);

create index shopify_orders_order_idx on wh.shopify_orders (workspace_id, connection_id, order_id);
create index shopify_orders_customer_idx on wh.shopify_orders (workspace_id, connection_id, customer_key)
  where customer_key is not null;

alter table wh.shopify_sales enable row level security;
alter table wh.shopify_sales force row level security;
create policy workspace_isolation on wh.shopify_sales
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table wh.shopify_orders enable row level security;
alter table wh.shopify_orders force row level security;
create policy workspace_isolation on wh.shopify_orders
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, delete on wh.shopify_sales, wh.shopify_orders to backcast_app, backcast_system;
