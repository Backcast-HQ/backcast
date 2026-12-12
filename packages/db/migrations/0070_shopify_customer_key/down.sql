revoke update (payload) on raw.records from backcast_app;
revoke update (customer_key) on wh.shopify_orders, wh.shopify_sales from backcast_app;
drop table pseudonym_erasures;
drop index raw.records_customer_key_idx;
drop index wh.shopify_orders_workspace_customer_idx;
drop index wh.shopify_sales_customer_idx;
alter table wh.shopify_sales drop column customer_key;
