---
"@backcast/connector-shopify": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/demo": minor
"@backcast/web": minor
---

Shopify sales lines keep the product they sold (ADR 0034): the title and variant as sold, the vendor, the SKU and the product type, in new columns on wh.shopify_sales (migration 0064). Queries, reports, the MCP server and the assistant can split and filter sales, discounts, returns, taxes and units by `product.title`, `product.variant`, `product.vendor`, `product.type` and `product.sku`. Orders and AOV answer null with a not_by_dimension warning. The sales query now reads 25 orders per page, down from 40. Sales loaded earlier have no product until the next full reload. The demo store sells a small coffee catalog.
