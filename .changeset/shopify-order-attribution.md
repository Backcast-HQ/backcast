---
"@backcast/connector-shopify": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/demo": minor
"@backcast/web": minor
---

Shopify orders and their sales now record new vs returning customers and where the order came from (ADR 0034). New vs returning comes from Shopify's customer order index, so no customer ID is read. Each order also keeps its sales channel, first discount code, and the last visit before it: landing page path, referring host, visit source and UTM tags. These are new columns on wh.shopify_orders and wh.shopify_sales (migration 0067).

New metrics: new and returning customer orders, new and returning customer revenue, returning customer rate and cost per new customer.

Orders and sales split and filter by `order.customer_type`, `order.sales_channel`, `order.discount_code`, `order.landing_page`, `order.referring_site`, `order.visit_source` and `order.utm_*`.

The orders query now reads 100 orders per page, down from 250. Orders loaded earlier have none of this until the next full reload. The demo store's orders carry it.
