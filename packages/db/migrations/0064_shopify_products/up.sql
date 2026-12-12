-- Products on Shopify sale lines (ADR 0034): what each product line sold, so sales, units,
-- discounts and returns split by product, variant, vendor, type and SKU. Lines that aren't products
-- (shipping, tips, fees) have none. Rows loaded before this migration have none until their order
-- is synced again.
alter table wh.shopify_sales
  -- The product's numeric id; null once the product is deleted.
  add column product_id text check (product_id ~ '^[0-9]{1,20}$'),
  -- The line item's title and variant title as sold, so old sales keep the names they sold under.
  add column product_title text check (length(product_title) between 1 and 255),
  add column variant_title text check (length(variant_title) between 1 and 255),
  add column vendor text check (length(vendor) between 1 and 255),
  add column sku text check (length(sku) between 1 and 255),
  -- The product's type now: a line item keeps none of its own.
  add column product_type text check (length(product_type) between 1 and 255);
