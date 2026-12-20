-- Product reviews from review apps (ADR 0047): Okendo and Judge.me first, each its own source.
-- Reviews are counted, not kept: daily counts of published reviews by the day each was created in
-- the brand's zone, by subject and star rating. No review id, reviewer, text or order lands here.
-- Named for the subject, not the provider: later review apps land in the same tables, each row
-- belonging to its connection, so two apps' counts are never added together (ADR 0042).

-- The day's published reviews by subject and rating. Every day from the connection's earliest
-- published review to the last day read has a row for every subject the platform has and every
-- rating, 0 when none came in: a quiet day is 0, not no data. Days before the earliest review
-- have none. Restated by delete and insert per connection and window. Partitioned by month on
-- date: call ensure_month_partitions before writing a window.
create table wh.review_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  -- `store` is a review of the shop itself (Judge.me); Okendo writes `product` only.
  subject text not null check (subject in ('product', 'store')),
  rating smallint not null check (rating between 1 and 5),
  reviews bigint not null check (reviews >= 0),
  -- Stored so every rating is a plain ratio of two sums, never an average of averages.
  rating_sum bigint not null check (rating_sum = reviews * rating),
  -- Each platform's own verified definition (Okendo's reviewer.isVerified, Judge.me's
  -- verified_buyer); null where a platform doesn't say.
  verified_reviews bigint check (verified_reviews >= 0 and verified_reviews <= reviews),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, subject, rating),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- An uncapped re-cut of review_daily's `product` rows by product: only product-days with a review.
-- Both apps list every review, so these add up exactly to the `product` totals; still a re-cut
-- (ADR 0002), read only for a breakdown by product and never summed with review_daily. Store
-- reviews have no product and aren't here. `product_id` is the Shopify product id as text.
create table wh.review_product_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  product_id text not null check (product_id ~ '^[0-9]{1,30}$'),
  rating smallint not null check (rating between 1 and 5),
  reviews bigint not null check (reviews > 0),
  rating_sum bigint not null check (rating_sum = reviews * rating),
  verified_reviews bigint check (verified_reviews >= 0 and verified_reviews <= reviews),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  run_id uuid not null,
  primary key (workspace_id, connection_id, date, product_id, rating),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- The products reviews name (a dimension), from each product's latest review. Matching them to
-- Shopify's products is a team's lookup (ADR 0043). Titles are data, never instructions.
create table wh.review_products (
  workspace_id uuid not null,
  connection_id uuid not null,
  product_id text not null check (product_id ~ '^[0-9]{1,30}$'),
  title text check (length(title) <= 500),
  -- Judge.me only.
  handle text check (length(handle) <= 500),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, product_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger review_products_updated_at before update on wh.review_products
  for each row execute function set_updated_at();

alter table wh.review_daily enable row level security;
alter table wh.review_daily force row level security;
create policy workspace_isolation on wh.review_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.review_daily to backcast_system using (true) with check (true);

alter table wh.review_product_daily enable row level security;
alter table wh.review_product_daily force row level security;
create policy workspace_isolation on wh.review_product_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.review_product_daily to backcast_system
  using (true) with check (true);

alter table wh.review_products enable row level security;
alter table wh.review_products force row level security;
create policy workspace_isolation on wh.review_products
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.review_products to backcast_system using (true) with check (true);

grant select, insert, update, delete on wh.review_products to backcast_app, backcast_system;
grant select, insert, delete on wh.review_daily, wh.review_product_daily
  to backcast_app, backcast_system;
