---
"@backcast/connector-shopify": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/demo": minor
"@backcast/web": minor
---

Shopify orders and their sales now record new vs returning customers and where the order came from (ADR 0034). New vs returning comes from Shopify's customer order index, so no customer ID is read. Each order also keeps its sales channel, first discount code, and the last visit before it: landing page path, referring host, visit source and UTM tags. Migration 0067 adds the columns to Shopify orders and sales.

New metrics: new and returning customer orders, new and returning customer revenue, returning customer rate and cost per new customer.

Orders and sales split and filter by `order.customer_type`, `order.sales_channel`, `order.discount_code`, `order.landing_page`, `order.referring_site`, `order.visit_source` and `order.utm_*`.

Syncs read orders in smaller pages (100, down from 250). Orders loaded before the upgrade have none of this until they're loaded again. The demo store's orders carry it.
