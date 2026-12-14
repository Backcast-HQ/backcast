-- The customer's pseudonym on Shopify sale lines too (ADR 0034), so sales split and count by
-- customer, as orders do. It's the workspace's keyed hash of the customer's id, never the id.
-- Guest checkouts, and shops that don't share customers, have none. Rows loaded before this
-- migration have none until their order is synced again.
alter table wh.shopify_sales
  add column customer_key text check (customer_key ~ '^[0-9a-f]{64}$');

-- A customer is found across the workspace's stores by key: for distinct counts and cohorts, and to
-- erase a customer on Shopify's customers/redact.
create index shopify_sales_customer_idx on wh.shopify_sales (workspace_id, customer_key)
  where customer_key is not null;
create index shopify_orders_workspace_customer_idx
  on wh.shopify_orders (workspace_id, customer_key, customer_order_index)
  where customer_key is not null;

-- Raw Shopify rows by the pseudonym in their payload, so an erasure finds every one, including rows
-- the warehouse never loaded (mid-sync, a failed load, past its retention).
create index records_customer_key_idx on raw.records (workspace_id, (payload ->> 'customerKey'))
  where stream in ('orders', 'sales') and payload ? 'customerKey';

-- Pseudonyms erased at a person's request (Shopify's customers/redact). Only the pseudonym is kept,
-- itself a keyed hash, so a later sync or reload that reads the person again lands them as nobody:
-- raw rows are scrubbed of an erased pseudonym as they land, and the warehouse loads from raw.
create table pseudonym_erasures (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  pseudonym text not null check (pseudonym ~ '^[0-9a-f]{64}$'),
  erased_at timestamptz not null default now(),
  primary key (workspace_id, pseudonym)
);

alter table pseudonym_erasures enable row level security;
alter table pseudonym_erasures force row level security;
create policy workspace_isolation on pseudonym_erasures
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on pseudonym_erasures to backcast_system using (true) with check (true);

-- Erased by the web app, inside the workspace; read by the worker's raw loads. Never updated or
-- deleted but with the workspace.
grant select, insert on pseudonym_erasures to backcast_app;
grant select on pseudonym_erasures to backcast_system;

-- Erasing a pseudonym already landed nulls it where it sits: the only change the app may make to
-- these rows, column by column.
grant update (customer_key) on wh.shopify_orders, wh.shopify_sales to backcast_app;
grant update (payload) on raw.records to backcast_app;
