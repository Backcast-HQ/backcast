-- Where a Shopify order came from and whose it was (ADR 0034), on each order and on every sale line
-- of it, so orders and sales split by customer type, sales channel, discount code and the last
-- visit before the order, without a join. None of it is customer data: the customer's order index
-- says first or repeat purchase without saying who; the landing page is a path and the referrer a
-- host. Rows loaded before this migration have none until their order is synced again.
alter table wh.shopify_orders
  -- The order's position in its customer's orders, from 1; null when Shopify doesn't know.
  add column customer_order_index integer check (customer_order_index >= 1),
  -- new on a customer's first order, returning after.
  add column customer_type text check (customer_type in ('new', 'returning')),
  -- The app the order came through: Online Store, Point of Sale, Shop.
  add column sales_channel text check (length(sales_channel) between 1 and 200),
  add column discount_code text check (length(discount_code) between 1 and 200),
  -- The last visit before the order: its landing page's path, its referrer's host, Shopify's name
  -- for its source, and its UTM tags.
  add column landing_path text check (length(landing_path) between 1 and 500),
  add column referring_host text check (length(referring_host) between 1 and 255),
  add column visit_source text check (length(visit_source) between 1 and 200),
  add column utm_source text check (length(utm_source) between 1 and 200),
  add column utm_medium text check (length(utm_medium) between 1 and 200),
  add column utm_campaign text check (length(utm_campaign) between 1 and 200),
  add column utm_content text check (length(utm_content) between 1 and 200),
  add column utm_term text check (length(utm_term) between 1 and 200),
  add constraint shopify_orders_customer_type check (
    (customer_order_index is null and customer_type is null)
    or (customer_order_index = 1 and customer_type = 'new')
    or (customer_order_index > 1 and customer_type = 'returning')
  );

alter table wh.shopify_sales
  add column customer_order_index integer check (customer_order_index >= 1),
  add column customer_type text check (customer_type in ('new', 'returning')),
  add column sales_channel text check (length(sales_channel) between 1 and 200),
  add column discount_code text check (length(discount_code) between 1 and 200),
  add column landing_path text check (length(landing_path) between 1 and 500),
  add column referring_host text check (length(referring_host) between 1 and 255),
  add column visit_source text check (length(visit_source) between 1 and 200),
  add column utm_source text check (length(utm_source) between 1 and 200),
  add column utm_medium text check (length(utm_medium) between 1 and 200),
  add column utm_campaign text check (length(utm_campaign) between 1 and 200),
  add column utm_content text check (length(utm_content) between 1 and 200),
  add column utm_term text check (length(utm_term) between 1 and 200),
  add constraint shopify_sales_customer_type check (
    (customer_order_index is null and customer_type is null)
    or (customer_order_index = 1 and customer_type = 'new')
    or (customer_order_index > 1 and customer_type = 'returning')
  );
